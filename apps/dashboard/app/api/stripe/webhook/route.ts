import { billingConfig, handleStripeEvent, verifyWebhook } from '@/lib/billing';
import { getDb, getStripe } from '@/lib/server';
import { reportError } from '@trialguard/telemetry';

/**
 * Stripe webhook endpoint (`https://<dashboard>/api/stripe/webhook`). Subscribe it to
 * `checkout.session.completed` and `customer.subscription.*`. A 5xx makes Stripe retry, which is
 * safe: handling re-reads the subscription and applies its current state.
 */
export async function POST(req: Request): Promise<Response> {
  const cfg = billingConfig();
  const stripe = getStripe();
  if (!cfg || !stripe) return new Response('Billing is not configured', { status: 404 });

  let event;
  try {
    event = verifyWebhook(await req.text(), req.headers.get('stripe-signature'), cfg, 300);
  } catch {
    return new Response('Invalid signature', { status: 400 });
  }
  try {
    const outcome = await handleStripeEvent(getDb(), stripe, cfg, event);
    console.log(JSON.stringify({ msg: 'stripe webhook', event: event.id, type: event.type, ...outcome }));
    return Response.json({ received: true });
  } catch (err) {
    console.error(JSON.stringify({ msg: 'stripe webhook failed', event: event.id, type: event.type, err: String(err) }));
    reportError(err, { where: 'stripe-webhook', type: event.type });
    return new Response('Webhook handling failed', { status: 500 });
  }
}
