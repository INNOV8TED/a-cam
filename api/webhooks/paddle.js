import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB safety cap
const MAX_TIMESTAMP_DRIFT_SECONDS = 300; // 5 minutes per Paddle Billing docs
const ALLOWED_PRICE_IDS = new Set(
  (process.env.PADDLE_ALLOWED_PRICE_IDS || 'pri_01kq7a63cxaba5wej63ny4dn3z')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('error', reject);
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

export function verifyPaddleSignature(signatureHeader, rawBody, webhookSecret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof signatureHeader !== 'string' || !signatureHeader.trim() || !webhookSecret) {
    return { ok: false, reason: 'missing_signature_or_secret' };
  }

  let ts = null;
  const h1List = [];

  for (const part of signatureHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === 'ts') ts = val;
    else if (key === 'h1' && val) h1List.push(val);
  }

  if (!ts || !/^\d+$/.test(ts) || h1List.length === 0) {
    return { ok: false, reason: 'malformed_signature_header' };
  }

  const tsNum = Number(ts);
  if (!Number.isSafeInteger(tsNum) || Math.abs(nowSeconds - tsNum) > MAX_TIMESTAMP_DRIFT_SECONDS) {
    return { ok: false, reason: 'timestamp_out_of_range' };
  }

  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${ts}:${rawBody}`)
    .digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  for (const candidate of h1List) {
    if (!/^[0-9a-fA-F]+$/.test(candidate) || candidate.length !== expectedHex.length) {
      continue;
    }
    const candidateBuf = Buffer.from(candidate, 'hex');
    if (candidateBuf.length === expectedBuf.length && crypto.timingSafeEqual(candidateBuf, expectedBuf)) {
      return { ok: true };
    }
  }

  return { ok: false, reason: 'signature_mismatch' };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const signatureHeader = req.headers['paddle-signature'];
  if (!signatureHeader) {
    return res.status(401).json({ error: 'Missing Paddle-Signature header' });
  }

  const webhookSecret = process.env.PADDLE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error('[PADDLE] PADDLE_WEBHOOK_SECRET env var is not configured');
    return res.status(500).json({ error: 'Webhook secret not configured' });
  }

  let rawBody;
  try {
    rawBody = await readRawBody(req);
  } catch (err) {
    const status = err.message === 'Payload too large' ? 413 : 400;
    return res.status(status).json({ error: err.message });
  }

  const verification = verifyPaddleSignature(signatureHeader, rawBody, webhookSecret);
  if (!verification.ok) {
    console.warn('[PADDLE] Rejected webhook:', verification.reason);
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  if (event.event_type !== 'transaction.completed') {
    return res.status(200).json({ status: 'ignored', reason: 'unhandled_event' });
  }
  if (event.data?.status !== 'completed') {
    return res.status(200).json({ status: 'ignored', reason: 'not_completed' });
  }

  const items = Array.isArray(event.data?.items) ? event.data.items : [];
  const matchedItem = items.find((it) => {
    const priceId = it?.price_id || it?.price?.id;
    return typeof priceId === 'string' && ALLOWED_PRICE_IDS.has(priceId);
  });
  if (!matchedItem) {
    return res.status(200).json({ status: 'ignored', reason: 'price_id_mismatch' });
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    console.error('[PADDLE] SUPABASE_SERVICE_ROLE_KEY env var is not configured');
    return res.status(500).json({ error: 'Database credentials not configured' });
  }

  const transactionId = event.data?.id;
  if (!transactionId || typeof transactionId !== 'string') {
    return res.status(400).json({ error: 'Missing transaction id' });
  }

  const email = event.data?.customer?.email || event.data?.customer_id || 'unknown';
  // Canonical product name so check_license(id, 'A-CAM') never breaks on arbitrary Paddle price descriptions
  const product = 'A-CAM';

  const supabaseUrl = process.env.SUPABASE_URL || 'https://owqmcooatjpkbytzifvd.supabase.co';
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const { error } = await supabase
    .from('licenses')
    .upsert(
      [{ id: transactionId, email, product }],
      { onConflict: 'id', ignoreDuplicates: true }
    );

  if (error) {
    console.error('[PADDLE] Supabase insert failed:', error.message);
    return res.status(500).json({ error: 'Failed to store license' });
  }

  return res.status(200).json({ status: 'success' });
}
