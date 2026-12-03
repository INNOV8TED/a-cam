// Heartbeat update for Vercel env propagation
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  'https://owqmcooatjpkbytzifvd.supabase.co',
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).send('Method Not Allowed');
  }

  // Paddle sends events as JSON in the body
  // Note: For a real production app, you should verify the Paddle signature here.
  // For now, we are focusing on the fulfillment logic.
  
  let body = '';
  req.on('data', chunk => {
    body += chunk.toString();
  });

  req.on('end', async () => {
    try {
      const event = JSON.parse(body);
      console.log('Received Paddle Event:', event.event_type);

      // Handle successful payment
      if (event.event_type === 'transaction.completed') {
        const transactionId = event.data.id;
        const email = event.data.customer?.email || 'unknown';
        const item = event.data.items?.[0];
        const product = item?.product?.name || item?.price?.description || item?.price?.name || 'A-CAM';
        console.log(`Fulfilling license for ${email}: ${transactionId}`);

        const { error } = await supabase
          .from('licenses')
          .insert([
            { 
              id: transactionId, 
              email: email, 
              product: product 
            }
          ]);

        if (error) {
          console.error('Supabase Error:', error);
        } else {
          console.log('License saved successfully.');
        }
      }

      res.status(200).json({ status: 'success' });
    } catch (err) {
      console.error('Webhook Error:', err);
      res.status(400).send('Webhook Error');
    }
  });
}
