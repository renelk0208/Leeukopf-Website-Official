import { Resend } from 'resend';
import { autoEmailNewLeads, esc, metaConfigured, readAutoEmail, syncMetaLeads } from './_shared/meta-leads';

/**
 * Runs every 15 minutes. Pulls new Facebook / Instagram lead-ad leads from Meta into the admin's
 * "Meta Leads" tab, sends each new lead the standard email automatically (if switched on in the tab),
 * and tells info@leeukopf.com who came in.
 *
 * Needs META_LEADS_ACCESS_TOKEN in Netlify (see netlify/functions/_shared/meta-leads.ts).
 * Switch off: Netlify → Environment variables → META_LEADS_SYNC = false.
 */
export const config = { schedule: '*/15 * * * *' };

const off = (v: string | undefined) => ['false', 'off', '0', 'no'].includes((v ?? '').trim().toLowerCase());

export default async () => {
  if (off(process.env.META_LEADS_SYNC)) return new Response('sync off');
  if (!metaConfigured()) {
    console.log('[meta-leads-sync] META_LEADS_ACCESS_TOKEN not set – skipping');
    return new Response('not configured');
  }
  try {
    await readAutoEmail(); // creates the automatic-email start date before the first import
    const { added, forms } = await syncMetaLeads();
    const emailed = await autoEmailNewLeads(added);
    console.log(`[meta-leads-sync] ${forms} forms, ${added.length} new leads, ${emailed} emailed automatically`);

    const apiKey = process.env.RESEND_API_KEY;
    if (added.length && apiKey) {
      const rows = added
        .map((l) => `<tr><td style="padding:4px 8px">${esc(l.fullName)}</td><td style="padding:4px 8px">${esc(l.email)}</td>
<td style="padding:4px 8px">${esc(l.phone)}</td><td style="padding:4px 8px">${esc(l.country)}</td><td style="padding:4px 8px">${esc(l.formName)}</td></tr>`)
        .join('');
      await new Resend(apiKey).emails.send({
        from: `Leeukopf Website <${process.env.RESEND_FROM_EMAIL || 'noreply@leeukopf.com'}>`,
        to: 'info@leeukopf.com',
        subject: `${added.length} new Meta lead${added.length === 1 ? '' : 's'}`,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px">
<p>${added.length} new lead${added.length === 1 ? '' : 's'} from Facebook / Instagram ads${emailed ? ` (${emailed} sent the standard email automatically)` : ''}:</p>
<table style="border-collapse:collapse" border="1">${rows}</table>
<p><a href="https://www.leeukopf.com/admin">Open Meta Leads in the admin</a></p></div>`,
      }).catch((err) => console.error('[meta-leads-sync] notification failed', err));
    }
    return new Response(`added ${added.length}`);
  } catch (err) {
    console.error('[meta-leads-sync] failed', err instanceof Error ? err.message : err);
    return new Response('failed', { status: 500 });
  }
};
