import { createHmac, timingSafeEqual } from 'node:crypto';
import { recordEmailEvent } from './_shared/meta-leads';

/**
 * Resend → leeukopf.com: delivery, open, click and bounce events for emails sent from the
 * admin "Meta Leads" tab, so each lead shows when the email was delivered and opened.
 *
 * Set up once in Resend → Webhooks → Add endpoint:
 *   URL     https://www.leeukopf.com/.netlify/functions/resend-webhook
 *   Events  email.delivered, email.opened, email.clicked, email.bounced, email.complained, email.delivery_delayed
 * then put the endpoint's signing secret (whsec_…) in Netlify as RESEND_WEBHOOK_SECRET.
 * Opens are only reported when open tracking is switched on for the sending domain in Resend.
 */

function verify(secret: string, id: string, timestamp: string, body: string, signatures: string): boolean {
  if (!id || !timestamp || !signatures) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > 5 * 60) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest();
  return signatures.split(' ').some((part) => {
    const sig = part.split(',')[1];
    if (!sig) return false;
    const given = Buffer.from(sig, 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    console.error('[resend-webhook] RESEND_WEBHOOK_SECRET is not set');
    return new Response('not configured', { status: 500 });
  }
  const body = await req.text();
  const ok = verify(
    secret,
    req.headers.get('svix-id') ?? '',
    req.headers.get('svix-timestamp') ?? '',
    body,
    req.headers.get('svix-signature') ?? '',
  );
  if (!ok) return new Response('invalid signature', { status: 401 });

  let event: { type?: string; created_at?: string; data?: { email_id?: string; bounce?: { message?: string } } };
  try {
    event = JSON.parse(body);
  } catch {
    return new Response('bad json', { status: 400 });
  }
  const id = event.data?.email_id;
  if (!id || !event.type) return new Response('ignored');
  const at = event.created_at && !Number.isNaN(Date.parse(event.created_at)) ? new Date(event.created_at).toISOString() : new Date().toISOString();
  try {
    const matched = await recordEmailEvent(id, event.type, at, event.data?.bounce?.message);
    return new Response(matched ? 'recorded' : 'not a lead email');
  } catch (err) {
    console.error('[resend-webhook] failed', err instanceof Error ? err.message : err);
    return new Response('error', { status: 500 });
  }
};
