# Security & Billing Operations — A-CAM

Concise runbook for Paddle Billing webhooks, Supabase licensing, RLS, and secret rotation. Never commit secret values to this repo.

---

## 1. Paddle Webhook Destinations & Price IDs

Paddle sends every subscribed event to every active destination, so each webhook filters by its own product's price ID(s) and writes a canonical `product` value.

| App | Webhook Endpoint | Event | Allowed Price ID(s) | Canonical `product` Written |
| --- | --- | --- | --- | --- |
| **A-CAM** (this repo) | `https://a-cam.in-no-v8.com/api/webhooks/paddle` | `transaction.completed` | `pri_01kq7a63cxaba5wej63ny4dn3z` | `A-CAM` |
| **Collage Machine** | `https://collage.in-no-v8.com/api/webhooks/paddle` | `transaction.completed` | `pri_01kq7a48jzp3zxxajzktx3wgx5` | `Collage Machine` |

- Handler: `api/webhooks/paddle.js` (`bodyParser: false`, reads raw UTF-8 body).
- Verification: checks `Paddle-Signature` (`ts` + `h1` HMAC-SHA256 over `${ts}:${rawBody}` using `crypto.timingSafeEqual`, ±300 s timestamp tolerance). Unsigned, tampered, or stale requests return `401`.
- Insertion gate: only upserts `{ id, email, product }` (`onConflict: 'id'`) when `event_type === 'transaction.completed'`, `data.status === 'completed'`, and an item matches `ALLOWED_PRICE_IDS`. Other statuses/products return `200` with `{"status":"ignored", ...}`.

---

## 2. Required Vercel Environment Variables (Names Only)

Set in **Vercel → Project (`a-cam`) → Settings → Environment Variables** (Production & Preview):

- `PADDLE_WEBHOOK_SECRET` — Signing secret for the A-CAM Paddle notification destination.
- `SUPABASE_URL` — Shared licensing Supabase project URL (`https://owqmcooatjpkbytzifvd.supabase.co`).
- `SUPABASE_SERVICE_ROLE_KEY` — Server-side Supabase service-role key (used only in `api/webhooks/paddle.js`).
- `SUPABASE_ANON_KEY` — Public anon key (client-safe only because RLS locks down tables).
- `PADDLE_ALLOWED_PRICE_IDS` *(optional)* — Comma-separated override/extension for allowed Paddle price IDs (defaults to `pri_01kq7a63cxaba5wej63ny4dn3z`).

---

## 3. Supabase RLS & `check_license` RPC

Shared Supabase project: `owqmcooatjpkbytzifvd.supabase.co`

- **`public.licenses` RLS:**
  - RLS is enabled (`relrowsecurity = true`), no `anon`/`authenticated` policies exist, and all direct table grants (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, etc.) are revoked from `PUBLIC`, `anon`, and `authenticated`.
  - Direct `anon` queries to `/rest/v1/licenses` return `401` (`permission denied`), so customer emails and licence IDs are never exposed.
  - Only `service_role` (server-side webhooks) can write to `public.licenses`.
- **`public.check_license(license_id text, product_prefix text DEFAULT 'A-CAM') RETURNS boolean`:**
  - `SECURITY DEFINER` with fixed `SET search_path = pg_catalog, public`.
  - Whitelists `product_prefix IN ('A-CAM', 'Collage Machine')` (blocks wildcard abuse like `'%'`).
  - Checks `EXISTS (SELECT 1 FROM public.licenses WHERE id = btrim(license_id) AND product ILIKE product_prefix || '%')`.
  - Returns only `true` or `false`. `EXECUTE` is granted to `anon`, `authenticated`, and `service_role`.
  - `js/state.js` calls `POST /rest/v1/rpc/check_license` with `{ license_id }` (default `'A-CAM'`). No hardcoded bypass keys exist; for test licences, insert a real row into `public.licenses`.

---

## 4. Supabase Keep-Alive Heartbeat

- Configured in the **Collage Machine** repo (`collage-machine/vercel.json`): `0 0 * * *` (once daily at **00:00 UTC**, Vercel Hobby plan maximum) calling `https://collage.in-no-v8.com/api/cron`.
- `api/cron.js` sends `Cache-Control: no-store` and upserts a 1-row heartbeat into `public.system_heartbeat` (`id = 'collage-cron'`, `last_ping = now()`), which is locked down to `service_role` only.
- To verify it ran: check **Vercel → `collage-machine` → Logs** filtered for `/api/cron` around 00:00 UTC (`200`), or run `SELECT * FROM public.system_heartbeat;` in Supabase SQL Editor and confirm `last_ping` is today's 00:00 UTC timestamp.

---

## 5. Zero-Downtime Webhook Secret Rotation

To rotate `PADDLE_WEBHOOK_SECRET` for A-CAM without dropping real payments:

1. **Create a new destination in Paddle** (**Developer Tools → Notifications → New destination**):
   - URL: `https://a-cam.in-no-v8.com/api/webhooks/paddle`
   - Events: `transaction.completed` only.
   - Leave the **old** destination active for now; copy the **new** destination's secret key.
2. **Update Vercel env var:** In **Vercel → `a-cam` → Settings → Environment Variables**, replace `PADDLE_WEBHOOK_SECRET` with the new secret (Production & Preview).
3. **Redeploy `a-cam`** (**Deployments → latest Production → Redeploy**) so serverless functions pick up the new env var.
4. **Test via Paddle Simulation:** Run a `transaction.completed` simulation against the **new** destination with `data.status = "completed"` and `data.items[0].price.id = "pri_01kq7a63cxaba5wej63ny4dn3z"`. Confirm HTTP `200 {"status":"success"}` and that `rpc/check_license` returns `true` for the simulated ID (then delete the simulated row from `public.licenses`).
5. **Deactivate/delete the old destination in Paddle.** (Any event that arrived during the brief cutover while the old destination was still firing will have returned `401` from the new deployment while the new destination simultaneously delivered and succeeded with `200`.)
