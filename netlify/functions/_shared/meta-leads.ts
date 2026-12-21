import { getStore } from '@netlify/blobs';

/**
 * Meta (Facebook / Instagram) lead-ad leads for the admin portal's "Meta Leads" tab.
 *
 * Stored in Netlify Blobs (not Supabase) so they stay separate from website registrations:
 *   meta-leads / leads.json     → every lead, newest first
 *   meta-leads / template.json  → the standard first-contact email (editable in the admin)
 *   meta-leads / sync.json      → last automatic sync result
 *
 * Automatic capture: meta-leads-sync (scheduled every 15 min) pulls new leads from the Graph API.
 * Needs Netlify env vars:
 *   META_LEADS_ACCESS_TOKEN  Page (or system-user) access token with leads_retrieval +
 *                            pages_read_engagement + pages_show_list for the Leeukopf page
 *   META_LEADS_PAGE_ID       optional, defaults to the Thermitek / Leeukopf Laboratories page
 *   META_GRAPH_VERSION       optional, defaults to v26.0
 */

export const DEFAULT_PAGE_ID = '706697112526756';
export const WHATSAPP_NUMBER = '+306940715233';
export const WHATSAPP_DISPLAY = '+30 694 071 5233';
const EMAIL_LOGO = 'https://www.leeukopf.com/img/Logos/leeukopf_email_logo.png';

export type LeadStatus = 'new' | 'contacted' | 'interested' | 'meeting' | 'samples' | 'won' | 'not_fit';
export const LEAD_STATUSES: LeadStatus[] = ['new', 'contacted', 'interested', 'meeting', 'samples', 'won', 'not_fit'];
export type LeadInterest = 'gelitup_distribution' | 'private_label_full' | 'bulk';
export const LEAD_INTERESTS: LeadInterest[] = ['gelitup_distribution', 'private_label_full', 'bulk'];
export const REGISTRATION_URL = 'https://www.leeukopf.com/client-registration?utm_source=meta&utm_medium=lead_ads&utm_campaign=lead_followup';

export type LeadEmail = {
  sentAt: string; sentBy: string; automatic?: boolean; to: string; subject: string; body: string; providerId: string | null;
  // filled in by resend-webhook (Resend delivery / open / click events)
  deliveredAt?: string | null; openedAt?: string | null; openCount?: number; clickedAt?: string | null;
  bouncedAt?: string | null; complainedAt?: string | null; problem?: string | null;
};

export type MetaLead = {
  id: string; // Meta lead id, or csv-… for imported rows without one
  createdTime: string; // ISO
  fullName: string;
  email: string;
  phone: string;
  country: string;
  formId: string;
  formName: string;
  campaignName: string;
  adName: string;
  platform: string; // fb / ig
  isOrganic: boolean;
  answers: Array<{ question: string; answer: string }>; // every field Meta returned
  source: 'meta_sync' | 'csv_import';
  status: LeadStatus;
  interests: LeadInterest[];
  notes: string;
  whatsappAt: string | null;
  meetingAt: string | null; // planned Zoom meeting (ISO)
  emails: LeadEmail[];
  addedAt: string;
  updatedAt: string;
};

export type EmailTemplate = { subject: string; body: string; updatedAt: string | null; updatedBy: string | null };
export type AutoEmailSettings = { enabled: boolean; since: string | null; updatedAt: string | null; updatedBy: string | null };
export type SyncState = { lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; lastAdded: number; forms: number };

const store = () => getStore({ name: 'meta-leads', consistency: 'strong' });

export async function readLeads(): Promise<MetaLead[]> {
  const data = (await store().get('leads.json', { type: 'json' })) as MetaLead[] | null;
  return Array.isArray(data) ? data : [];
}

export async function writeLeads(leads: MetaLead[]): Promise<void> {
  leads.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
  await store().setJSON('leads.json', leads);
}

export const DEFAULT_TEMPLATE: Omit<EmailTemplate, 'updatedAt' | 'updatedBy'> = {
  subject: '{{first_name}}, your GEL.IT.UP distribution & private label enquiry – next step',
  body: `Dear {{first_name}},

Thank you for your interest in Leeukopf Laboratories – we received your details through our {{form_name}} form.

To help us understand your business and your needs, please complete our short registration form on our website:
{{registration_link}}

In the form, please let us know which of these you are interested in:

1. GEL.IT.UP distribution – becoming an official GEL.IT.UP distributor in your country
2. Full-service private label – your own brand, from formulation and colours to bottles, labels and EU compliance
3. Bulk – professional gel products in bulk, for filling under your own brand

Once we have your registration, our team will come back to you with the right information and prices.

If you have any questions, you can also reach us on WhatsApp: {{whatsapp}} ({{whatsapp_link}}), or simply reply to this email.

Kind regards,
Leeukopf Laboratories
info@leeukopf.com | www.leeukopf.com`,
};

export async function readTemplate(): Promise<EmailTemplate> {
  const t = (await store().get('template.json', { type: 'json' })) as EmailTemplate | null;
  return t?.subject && t?.body ? t : { ...DEFAULT_TEMPLATE, updatedAt: null, updatedBy: null };
}

export async function writeTemplate(t: EmailTemplate): Promise<void> {
  await store().setJSON('template.json', t);
}

export async function readSyncState(): Promise<SyncState> {
  const s = (await store().get('sync.json', { type: 'json' })) as SyncState | null;
  return s ?? { lastRunAt: null, lastOkAt: null, lastError: null, lastAdded: 0, forms: 0 };
}

async function writeSyncState(s: SyncState): Promise<void> {
  await store().setJSON('sync.json', s);
}

/**
 * Automatic first email. When switched on, every NEW lead whose Meta date is after `since`
 * gets the standard email right after it is captured. Leads from before that are never
 * emailed automatically (send those by hand from the admin tab).
 */
export async function readAutoEmail(): Promise<AutoEmailSettings> {
  const s = (await store().get('auto-email.json', { type: 'json' })) as AutoEmailSettings | null;
  if (s) return s;
  // First run: on, starting now – so leads that already existed are not emailed.
  const initial: AutoEmailSettings = { enabled: true, since: new Date().toISOString(), updatedAt: null, updatedBy: 'default' };
  await store().setJSON('auto-email.json', initial);
  return initial;
}

export async function writeAutoEmail(s: AutoEmailSettings): Promise<void> {
  await store().setJSON('auto-email.json', s);
}

/** Sends the standard email to one lead and logs it on the lead (caller saves the list). */
export async function emailLead(
  lead: MetaLead,
  opts: { subject?: string; body?: string; sentBy: string; automatic?: boolean },
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('Email service is not configured (RESEND_API_KEY).');
  if (!lead.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) throw new Error('This lead has no valid email address.');
  const template = await readTemplate();
  // the admin editor shows the links as [Button: …] / [Chat on WhatsApp]; turn them back into the real links
  const unmark = (t: string) =>
    t.replace(/\[Button:\s*Complete your registration\]/gi, '{{registration_link}}').replace(/\[Chat on WhatsApp\]/gi, '{{whatsapp_link}}');
  const subject = fillTemplate(opts.subject || template.subject, lead).slice(0, 300);
  const text = fillTemplate(unmark(opts.body || template.body), lead).slice(0, 20000);
  const { Resend } = await import('resend');
  const result = await new Resend(apiKey).emails.send({
    // leeukopf.com is verified in Resend; override with META_LEADS_FROM_EMAIL if ever needed.
    from: `Leeukopf Laboratories <${process.env.META_LEADS_FROM_EMAIL || 'info@leeukopf.com'}>`,
    to: lead.email,
    replyTo: 'info@leeukopf.com',
    subject,
    text,
    html: textToHtml(text),
  });
  if (result.error) throw new Error(result.error.message);
  const now = new Date().toISOString();
  lead.emails.push({ sentAt: now, sentBy: opts.sentBy, automatic: Boolean(opts.automatic), to: lead.email, subject, body: text, providerId: result.data?.id ?? null });
  if (lead.status === 'new') lead.status = 'contacted';
  lead.updatedAt = now;
}

/** Emails new leads automatically, when switched on. Returns how many were sent. */
export async function autoEmailNewLeads(added: MetaLead[]): Promise<number> {
  const settings = await readAutoEmail();
  if (!settings.enabled || !settings.since || !added.length) return 0;
  const since = settings.since;
  const due = added.filter((l) => l.source === 'meta_sync' && !l.emails.length && l.email && l.createdTime >= since);
  if (!due.length) return 0;
  const leads = await readLeads();
  let sent = 0;
  for (const d of due) {
    const lead = leads.find((l) => l.id === d.id);
    if (!lead || lead.emails.length) continue;
    try {
      await emailLead(lead, { sentBy: 'automatic', automatic: true });
      sent++;
    } catch (err) {
      console.error('meta-leads: automatic email failed for', lead.id, err instanceof Error ? err.message : err);
    }
  }
  if (sent) await writeLeads(leads);
  return sent;
}

// ---------- helpers ----------

const PHONE_COUNTRIES: Array<[string, string]> = [
  ['+1', 'USA / Canada'], ['+7', 'Russia / Kazakhstan'], ['+20', 'Egypt'], ['+27', 'South Africa'], ['+30', 'Greece'],
  ['+31', 'Netherlands'], ['+32', 'Belgium'], ['+33', 'France'], ['+34', 'Spain'], ['+351', 'Portugal'], ['+352', 'Luxembourg'],
  ['+353', 'Ireland'], ['+355', 'Albania'], ['+356', 'Malta'], ['+357', 'Cyprus'], ['+358', 'Finland'], ['+359', 'Bulgaria'],
  ['+36', 'Hungary'], ['+370', 'Lithuania'], ['+371', 'Latvia'], ['+372', 'Estonia'], ['+373', 'Moldova'], ['+380', 'Ukraine'],
  ['+381', 'Serbia'], ['+382', 'Montenegro'], ['+383', 'Kosovo'], ['+385', 'Croatia'], ['+386', 'Slovenia'],
  ['+387', 'Bosnia and Herzegovina'], ['+389', 'North Macedonia'], ['+39', 'Italy'], ['+40', 'Romania'], ['+41', 'Switzerland'],
  ['+420', 'Czechia'], ['+421', 'Slovakia'], ['+43', 'Austria'], ['+44', 'United Kingdom'], ['+45', 'Denmark'], ['+46', 'Sweden'],
  ['+47', 'Norway'], ['+48', 'Poland'], ['+49', 'Germany'], ['+90', 'Turkey'], ['+971', 'UAE'], ['+966', 'Saudi Arabia'],
  ['+972', 'Israel'], ['+590', 'Guadeloupe (FR)'], ['+596', 'Martinique (FR)'], ['+262', 'Réunion (FR)'],
];

export function countryFromPhone(phone: string): string {
  const p = phone.replace(/[^\d+]/g, '');
  if (!p.startsWith('+')) return '';
  const hit = PHONE_COUNTRIES.filter(([code]) => p.startsWith(code)).sort((a, b) => b[0].length - a[0].length)[0];
  return hit?.[1] ?? '';
}

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function firstName(fullName: string): string {
  const cleaned = fullName.replace(/[•|/].*$/, '').trim();
  return cleaned.split(/\s+/)[0] || 'there';
}

/** Fills {{placeholders}} in the template for one lead (plain text). */
export function fillTemplate(text: string, lead: Pick<MetaLead, 'fullName' | 'formName' | 'country'>): string {
  const wa = WHATSAPP_NUMBER;
  const vars: Record<string, string> = {
    first_name: firstName(lead.fullName),
    full_name: lead.fullName,
    form_name: lead.formName || 'Facebook',
    country: lead.country || '',
    whatsapp: WHATSAPP_DISPLAY,
    whatsapp_link: `https://wa.me/${wa.replace(/\D/g, '')}`,
    registration_link: REGISTRATION_URL,
  };
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => (k in vars ? vars[k] : m));
}

/**
 * Plain text → branded HTML email. The registration address becomes a button, the WhatsApp
 * address a "Chat on WhatsApp" link, other web addresses short link text — no long raw URLs.
 */
export function textToHtml(text: string): string {
  const waUrl = `https://wa.me/${WHATSAPP_NUMBER.replace(/\D/g, '')}`;
  const linkText = (url: string) => {
    try {
      const u = new URL(url);
      return (u.hostname + u.pathname).replace(/^www\./, 'www.').replace(/\/$/, '');
    } catch {
      return url;
    }
  };
  const button = (url: string, label: string) =>
    `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:6px 0 18px"><tr><td style="border-radius:6px;background:#1f2566">` +
    `<a href="${url}" style="display:inline-block;padding:13px 26px;color:#ffffff;font-weight:bold;text-decoration:none;font-size:15px">${label}</a></td></tr></table>`;

  const paragraphs = text.trim().split(/\n{2,}/).map((para) => {
    const regBase = REGISTRATION_URL.split('?')[0];
    const lines = para.split('\n').map((line) => {
      // a line that is only the registration address → button
      if (line.trim().startsWith(regBase) && !/\s/.test(line.trim())) return `\uE001${button(esc(line.trim()), 'Complete your registration')}`;
      const placeholders: string[] = [];
      const keep = (html: string) => `\uE000${placeholders.push(html) - 1}\uE000`;
      let out = line
        .replace(/\s*\((https:\/\/wa\.me\/\d+)\)/g, (_m, url: string) => ' ' + keep(`(<a href="${esc(url)}" style="color:#1f2566;font-weight:bold">Chat on WhatsApp</a>)`))
        .replace(/https?:\/\/[^\s)]+/g, (url) =>
          keep(url.startsWith(REGISTRATION_URL.split('?')[0])
            ? `<a href="${esc(url)}" style="color:#1f2566;font-weight:bold">registration form</a>`
            : url.startsWith(waUrl)
              ? `<a href="${esc(url)}" style="color:#1f2566;font-weight:bold">Chat on WhatsApp</a>`
              : `<a href="${esc(url)}" style="color:#1f2566">${esc(linkText(url))}</a>`))
        .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, (mail) => keep(`<a href="mailto:${esc(mail)}" style="color:#1f2566">${esc(mail)}</a>`))
        .replace(/\bwww\.leeukopf\.com\b/g, () => keep(`<a href="https://www.leeukopf.com" style="color:#1f2566">www.leeukopf.com</a>`));
      out = esc(out).replace(/\uE000(\d+)\uE000/g, (_m, i: string) => placeholders[Number(i)]);
      return out;
    });
    // keep buttons outside <p> so they render as blocks
    const parts: string[] = [];
    let current: string[] = [];
    const flush = () => {
      if (current.length) parts.push(`<p style="margin:0 0 14px">${current.join('<br>')}</p>`);
      current = [];
    };
    for (const l of lines) {
      if (l.startsWith('\uE001')) {
        flush();
        parts.push(l.slice(1));
      } else current.push(l);
    }
    flush();
    return parts.join('');
  });

  return `<div style="background:#f4f5f8;padding:24px 12px">
<div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:8px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2933">
<div style="padding:22px 28px 10px;text-align:center;border-bottom:1px solid #e6e8ef"><img src="${EMAIL_LOGO}" alt="Leeukopf Laboratories" width="190" style="max-width:190px;height:auto"></div>
<div style="padding:24px 28px 10px">${paragraphs.join('')}</div>
<div style="padding:14px 28px;background:#f8f9fb;color:#6b7280;font-size:12px;text-align:center">Leeukopf Laboratories · EU manufacturer of professional nail products · <a href="https://www.leeukopf.com" style="color:#6b7280">www.leeukopf.com</a></div>
</div></div>`;
}

function blankLead(partial: Partial<MetaLead> & Pick<MetaLead, 'id' | 'createdTime'>): MetaLead {
  const now = new Date().toISOString();
  return {
    fullName: '', email: '', phone: '', country: '', formId: '', formName: '', campaignName: '', adName: '', platform: '',
    isOrganic: false, answers: [], source: 'meta_sync', status: 'new', interests: [], notes: '', whatsappAt: null,
    meetingAt: null, emails: [], addedAt: now, updatedAt: now, ...partial,
  };
}

/** Adds leads that are not stored yet (by id, then by email+form). Returns the ones added. */
export async function mergeLeads(incoming: MetaLead[]): Promise<MetaLead[]> {
  const leads = await readLeads();
  const ids = new Set(leads.map((l) => l.id));
  const keys = new Set(leads.map((l) => `${l.email.toLowerCase()}|${l.formName.toLowerCase()}`));
  const added: MetaLead[] = [];
  for (const lead of incoming) {
    const key = `${lead.email.toLowerCase()}|${lead.formName.toLowerCase()}`;
    if (ids.has(lead.id) || (lead.email && keys.has(key))) {
      // fill in Meta ids / details on a row that came from a CSV import first
      const existing = leads.find((l) => l.id === lead.id || (lead.email && `${l.email.toLowerCase()}|${l.formName.toLowerCase()}` === key));
      if (existing && existing.source === 'csv_import' && lead.source === 'meta_sync') {
        Object.assign(existing, {
          id: lead.id, formId: lead.formId, campaignName: lead.campaignName, adName: lead.adName, platform: lead.platform,
          answers: lead.answers.length ? lead.answers : existing.answers, source: 'meta_sync' as const,
        });
      }
      continue;
    }
    ids.add(lead.id);
    keys.add(key);
    leads.push(lead);
    added.push(lead);
  }
  await writeLeads(leads);
  return added;
}

// ---------- Meta Graph API sync ----------

type GraphField = { name: string; values?: string[] };
type GraphLead = {
  id: string; created_time: string; field_data?: GraphField[]; ad_name?: string; campaign_name?: string;
  platform?: string; is_organic?: boolean; form_id?: string;
};

const pick = (fields: GraphField[], ...names: string[]) => {
  for (const n of names) {
    const f = fields.find((x) => x.name.toLowerCase() === n);
    if (f?.values?.[0]) return f.values[0];
  }
  return '';
};

const prettyQuestion = (name: string) => name.replace(/_/g, ' ').replace(/\?$/, '').replace(/^\w/, (c) => c.toUpperCase());

async function graph<T>(path: string, token: string, params: Record<string, string> = {}): Promise<T> {
  const version = process.env.META_GRAPH_VERSION || 'v26.0';
  const url = path.startsWith('https://')
    ? new URL(path)
    : new URL(`https://graph.facebook.com/${version}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (!url.searchParams.has('access_token')) url.searchParams.set('access_token', token);
  const res = await fetch(url);
  const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok || data.error) throw new Error(`Meta API: ${data.error?.message || res.statusText}`);
  return data;
}

export function metaConfigured(): boolean {
  return Boolean(process.env.META_LEADS_ACCESS_TOKEN);
}

/** Pulls every lead from every lead form on the page and stores the new ones. */
export async function syncMetaLeads(): Promise<{ added: MetaLead[]; forms: number }> {
  const token = process.env.META_LEADS_ACCESS_TOKEN;
  const state = await readSyncState();
  const runAt = new Date().toISOString();
  if (!token) {
    await writeSyncState({ ...state, lastRunAt: runAt, lastError: 'META_LEADS_ACCESS_TOKEN is not set in Netlify.' });
    throw new Error('Automatic Meta sync is not connected yet: META_LEADS_ACCESS_TOKEN is not set in Netlify.');
  }
  const pageId = process.env.META_LEADS_PAGE_ID || DEFAULT_PAGE_ID;
  try {
    const forms: Array<{ id: string; name: string }> = [];
    let next: string | undefined = `${pageId}/leadgen_forms`;
    let params: Record<string, string> = { fields: 'id,name,status', limit: '100' };
    while (next) {
      const page: { data: Array<{ id: string; name: string }>; paging?: { next?: string } } = await graph(next, token, params);
      forms.push(...page.data);
      next = page.paging?.next;
      params = {};
    }

    const incoming: MetaLead[] = [];
    for (const form of forms) {
      let url: string | undefined = `${form.id}/leads`;
      let p: Record<string, string> = {
        fields: 'id,created_time,field_data,ad_name,campaign_name,platform,is_organic,form_id',
        limit: '100',
      };
      while (url) {
        const page: { data: GraphLead[]; paging?: { next?: string } } = await graph(url, token, p);
        for (const g of page.data) {
          const fields = g.field_data ?? [];
          const fullName = pick(fields, 'full_name', 'name') || [pick(fields, 'first_name'), pick(fields, 'last_name')].filter(Boolean).join(' ');
          const phone = pick(fields, 'phone_number', 'phone');
          const known = new Set(['full_name', 'name', 'first_name', 'last_name', 'email', 'phone_number', 'phone']);
          incoming.push(blankLead({
            id: g.id,
            createdTime: new Date(g.created_time).toISOString(),
            fullName,
            email: pick(fields, 'email').trim(),
            phone,
            country: pick(fields, 'country') || countryFromPhone(phone),
            formId: form.id,
            formName: form.name,
            campaignName: g.campaign_name ?? '',
            adName: g.ad_name ?? '',
            platform: g.platform ?? '',
            isOrganic: Boolean(g.is_organic),
            answers: fields
              .filter((f) => !known.has(f.name.toLowerCase()))
              .map((f) => ({ question: prettyQuestion(f.name), answer: (f.values ?? []).join(', ') })),
            source: 'meta_sync',
          }));
        }
        url = page.paging?.next;
        p = {};
      }
    }
    const added = await mergeLeads(incoming);
    await writeSyncState({ lastRunAt: runAt, lastOkAt: runAt, lastError: null, lastAdded: added.length, forms: forms.length });
    return { added, forms: forms.length };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await writeSyncState({ ...state, lastRunAt: runAt, lastError: message });
    throw err;
  }
}

// ---------- CSV import (Meta Leads Centre "Download leads") ----------

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const t = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

function parseMetaDate(s: string): string {
  // Leads Centre export: "12/20/2026 8:31pm" in US Pacific time
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*([ap]m)?$/i);
  if (m) {
    let h = Number(m[4]) % 12;
    if (m[6]?.toLowerCase() === 'pm') h += 12;
    const utc = Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), h, Number(m[5]));
    const month = Number(m[1]);
    const pacificOffsetHours = month >= 4 && month <= 10 ? 7 : 8; // PDT / PST (close enough at the DST edges)
    return new Date(utc + pacificOffsetHours * 3600_000).toISOString();
  }
  const d = Date.parse(s);
  return Number.isNaN(d) ? new Date().toISOString() : new Date(d).toISOString();
}

export function leadsFromCsv(text: string): MetaLead[] {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const iId = col('id', 'lead id', 'lead_id');
  const iCreated = col('created', 'created_time', 'created time', 'date');
  const iName = col('name', 'full name', 'full_name');
  const iEmail = col('email address', 'email');
  const iPhone = col('phone', 'phone number', 'phone_number');
  const iForm = col('form', 'form name', 'form_name');
  const iSource = col('source');
  const iCampaign = col('campaign', 'campaign name', 'campaign_name');
  const iAd = col('ad', 'ad name', 'ad_name');
  const iPlatform = col('platform', 'channel');
  const skip = new Set([iId, iCreated, iName, iEmail, iPhone, iForm, iSource, iCampaign, iAd, iPlatform].filter((i) => i >= 0));
  return rows.slice(1).flatMap((r) => {
    const get = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
    const email = get(iEmail);
    const fullName = get(iName);
    if (!email && !fullName) return [];
    const phone = get(iPhone);
    const createdTime = parseMetaDate(get(iCreated));
    const answers = head
      .map((h, i) => ({ question: rows[0][i], answer: get(i), i }))
      .filter((a) => !skip.has(a.i) && a.answer && !['stage', 'owner', 'labels'].includes(head[a.i]))
      .map(({ question, answer }) => ({ question, answer }));
    return [blankLead({
      id: get(iId) || `csv-${createdTime}-${email.toLowerCase() || fullName.toLowerCase()}`,
      createdTime,
      fullName,
      email,
      phone,
      country: countryFromPhone(phone),
      formName: get(iForm) || (get(iPlatform).toLowerCase() === 'instagram' ? 'Instagram (organic)' : ''),
      campaignName: get(iCampaign),
      adName: get(iAd),
      platform: get(iPlatform),
      isOrganic: get(iSource).toLowerCase() === 'organic',
      answers,
      source: 'csv_import',
    })];
  });
}


/** Records a Resend event (delivered / opened / clicked / bounced) on the email it belongs to. */
export async function recordEmailEvent(
  providerId: string,
  type: string,
  at: string,
  detail?: string,
): Promise<boolean> {
  const leads = await readLeads();
  for (const lead of leads) {
    const mail = lead.emails.find((m) => m.providerId === providerId);
    if (!mail) continue;
    if (type === 'email.delivered') mail.deliveredAt = mail.deliveredAt ?? at;
    else if (type === 'email.opened') {
      mail.openedAt = mail.openedAt ?? at;
      mail.openCount = (mail.openCount ?? 0) + 1;
    } else if (type === 'email.clicked') mail.clickedAt = mail.clickedAt ?? at;
    else if (type === 'email.bounced') {
      mail.bouncedAt = at;
      mail.problem = detail || 'Bounced';
    } else if (type === 'email.complained') {
      mail.complainedAt = at;
      mail.problem = 'Marked as spam';
    } else if (type === 'email.delivery_delayed') mail.problem = mail.problem ?? 'Delivery delayed';
    else return false;
    lead.updatedAt = new Date().toISOString();
    await writeLeads(leads);
    return true;
  }
  return false;
}
