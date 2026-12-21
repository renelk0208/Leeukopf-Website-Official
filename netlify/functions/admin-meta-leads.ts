import type { Handler } from '@netlify/functions';
import { createClient } from '@supabase/supabase-js';
import { asModernFunction } from './_shared/lambda-adapter';
import {
  DEFAULT_TEMPLATE,
  LEAD_INTERESTS,
  LEAD_STATUSES,
  REGISTRATION_URL,
  WHATSAPP_NUMBER,
  autoEmailNewLeads,
  emailLead,
  readAutoEmail,
  writeAutoEmail,
  leadsFromCsv,
  mergeLeads,
  metaConfigured,
  readLeads,
  readSyncState,
  readTemplate,
  syncMetaLeads,
  writeLeads,
  writeTemplate,
  type LeadInterest,
  type LeadStatus,
} from './_shared/meta-leads';

/**
 * Admin portal → "Meta Leads": leads from Facebook / Instagram lead ads, kept apart from website registrations.
 * Access: owners in ADMIN_APPROVER_EMAILS, or active staff with the view_clients permission.
 *
 * GET                                              → leads, standard email template, sync status
 * POST { action: 'update', id, patch }             → status, interests, notes, whatsappAt, meetingAt
 * POST { action: 'send_email', id, subject, body } → sends the (edited) standard email from info@leeukopf.com and logs it
 * POST { action: 'save_template', subject, body }  → saves the standard email ({{first_name}}, {{form_name}}, {{whatsapp}}, …)
 * POST { action: 'reset_template' }                → back to the built-in standard email
 * POST { action: 'auto_email', enabled }          → switch the automatic first email on/off (on = new leads from now on)
 * POST { action: 'sync' }                          → pull new leads from Meta now
 * POST { action: 'import_csv', csv }               → import a Leads Centre "Download leads" CSV
 */

function corsHeaders(origin: string | undefined): Record<string, string> {
  const allowed = ['https://leeukopf.com', 'https://www.leeukopf.com', 'http://localhost:5173', 'http://localhost:5174'];
  const ok = origin && (allowed.includes(origin) || origin.endsWith('.netlify.app'));
  return {
    'Access-Control-Allow-Origin': ok ? origin! : 'https://leeukopf.com',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
}

const isIso = (v: unknown) => v === null || (typeof v === 'string' && !Number.isNaN(Date.parse(v)));

export const lambdaHandler: Handler = async (event) => {
  const headers = corsHeaders(event.headers.origin);
  const reply = (statusCode: number, body: Record<string, unknown>) => ({ statusCode, headers, body: JSON.stringify(body) });
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '{}' };

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) return reply(500, { success: false, message: 'Supabase environment is not fully configured.' });

  const auth = (event.headers.authorization || event.headers.Authorization || '').trim();
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : auth;
  if (!token) return reply(401, { success: false, message: 'Missing authorization token.' });

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user?.email) return reply(401, { success: false, message: 'Unauthorized admin session.' });

  const email = authData.user.email.trim().toLowerCase();
  const owners = (process.env.ADMIN_APPROVER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!owners.includes(email)) {
    const { data: staff } = await admin.from('admin_staff').select('permissions, is_active').eq('email', email).maybeSingle();
    const perms = staff?.permissions as Record<string, boolean> | null;
    if (!staff?.is_active || !perms?.view_clients) {
      return reply(403, { success: false, message: 'Forbidden: account is not allowed to view leads.' });
    }
  }

  try {
    if (event.httpMethod === 'GET') {
      const [leads, template, sync, autoEmail] = await Promise.all([readLeads(), readTemplate(), readSyncState(), readAutoEmail()]);
      return reply(200, {
        success: true,
        leads,
        template,
        defaultTemplate: DEFAULT_TEMPLATE,
        sync: { ...sync, configured: metaConfigured() },
        autoEmail,
        emailTracking: Boolean(process.env.RESEND_WEBHOOK_SECRET),
        whatsapp: WHATSAPP_NUMBER,
        registrationUrl: REGISTRATION_URL,
      });
    }

    if (event.httpMethod !== 'POST') return reply(405, { success: false, message: 'Method Not Allowed' });

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return reply(400, { success: false, message: 'Invalid JSON.' });
    }
    const action = body.action;

    if (action === 'update') {
      const leads = await readLeads();
      const lead = leads.find((l) => l.id === body.id);
      if (!lead) return reply(404, { success: false, message: 'Lead not found.' });
      const patch = (body.patch ?? {}) as Record<string, unknown>;
      if (patch.status !== undefined) {
        if (!LEAD_STATUSES.includes(patch.status as LeadStatus)) return reply(400, { success: false, message: 'Unknown status.' });
        lead.status = patch.status as LeadStatus;
      }
      if (patch.interests !== undefined) {
        if (!Array.isArray(patch.interests)) return reply(400, { success: false, message: 'Interests must be a list.' });
        lead.interests = (patch.interests as string[]).filter((i): i is LeadInterest => LEAD_INTERESTS.includes(i as LeadInterest));
      }
      if (patch.notes !== undefined) lead.notes = String(patch.notes).slice(0, 5000);
      if (patch.whatsappAt !== undefined) {
        if (!isIso(patch.whatsappAt)) return reply(400, { success: false, message: 'Invalid WhatsApp date.' });
        lead.whatsappAt = patch.whatsappAt as string | null;
      }
      if (patch.meetingAt !== undefined) {
        if (!isIso(patch.meetingAt)) return reply(400, { success: false, message: 'Invalid meeting date.' });
        lead.meetingAt = patch.meetingAt as string | null;
      }
      lead.updatedAt = new Date().toISOString();
      await writeLeads(leads);
      return reply(200, { success: true, lead });
    }

    if (action === 'send_email') {
      const leads = await readLeads();
      const lead = leads.find((l) => l.id === body.id);
      if (!lead) return reply(404, { success: false, message: 'Lead not found.' });
      await emailLead(lead, { subject: body.subject ? String(body.subject) : undefined, body: body.body ? String(body.body) : undefined, sentBy: email });
      await writeLeads(leads);
      console.log(`admin-meta-leads: ${email} emailed lead ${lead.id}`);
      return reply(200, { success: true, lead });
    }

    if (action === 'auto_email') {
      const current = await readAutoEmail();
      const enabled = Boolean(body.enabled);
      const now = new Date().toISOString();
      // Switching on starts from now, so leads that arrived while it was off are not emailed by surprise.
      const autoEmail = { enabled, since: enabled ? (current.enabled ? current.since : now) : current.since, updatedAt: now, updatedBy: email };
      await writeAutoEmail(autoEmail);
      return reply(200, { success: true, autoEmail });
    }

    if (action === 'save_template') {
      const subject = String(body.subject || '').trim();
      const text = String(body.body || '').trim();
      if (!subject || !text) return reply(400, { success: false, message: 'Subject and text are both needed.' });
      const template = { subject: subject.slice(0, 300), body: text.slice(0, 20000), updatedAt: new Date().toISOString(), updatedBy: email };
      await writeTemplate(template);
      return reply(200, { success: true, template });
    }

    if (action === 'reset_template') {
      const template = { ...DEFAULT_TEMPLATE, updatedAt: new Date().toISOString(), updatedBy: email };
      await writeTemplate(template);
      return reply(200, { success: true, template });
    }

    if (action === 'sync') {
      await readAutoEmail(); // make sure the automatic-email start date exists before the first import
      const { added, forms } = await syncMetaLeads();
      const emailed = await autoEmailNewLeads(added);
      return reply(200, { success: true, added: added.length, emailed, forms, leads: await readLeads(), sync: { ...(await readSyncState()), configured: true } });
    }

    if (action === 'import_csv') {
      const csv = String(body.csv || '');
      if (!csv.trim()) return reply(400, { success: false, message: 'The file is empty.' });
      if (csv.length > 2_000_000) return reply(400, { success: false, message: 'The file is too large.' });
      const parsed = leadsFromCsv(csv);
      if (!parsed.length) return reply(400, { success: false, message: 'No leads found in this file. Use Leads Centre → Download leads (CSV).' });
      const added = await mergeLeads(parsed);
      return reply(200, { success: true, found: parsed.length, added: added.length, leads: await readLeads() });
    }

    return reply(400, { success: false, message: 'Unknown action.' });
  } catch (err) {
    console.error('admin-meta-leads failed', err instanceof Error ? err.message : err);
    return reply(500, { success: false, message: err instanceof Error ? err.message : 'Unexpected error' });
  }
};

export default asModernFunction(lambdaHandler);
