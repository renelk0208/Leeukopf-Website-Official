import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Download, Mail, MessageCircle, RefreshCw, Search, Send, Upload, Video } from 'lucide-react';
import { getNetlifyFunctionUrl } from '../../lib/netlifyFunctions';

type LeadStatus = 'new' | 'contacted' | 'interested' | 'meeting' | 'samples' | 'won' | 'not_fit';
type LeadInterest = 'gelitup_distribution' | 'private_label_full' | 'bulk';

type LeadEmail = {
  sentAt: string; sentBy: string; automatic?: boolean; to: string; subject: string; body: string;
  deliveredAt?: string | null; openedAt?: string | null; openCount?: number; clickedAt?: string | null;
  bouncedAt?: string | null; complainedAt?: string | null; problem?: string | null;
};

function emailState(m: LeadEmail): { label: string; cls: string } {
  if (m.bouncedAt || m.complainedAt) return { label: m.problem || 'Bounced', cls: 'text-red-300' };
  if (m.clickedAt) return { label: 'Clicked registration', cls: 'text-emerald-300' };
  if (m.openedAt) return { label: 'Opened', cls: 'text-emerald-300' };
  if (m.deliveredAt) return { label: 'Delivered', cls: 'text-cyan-300' };
  return { label: 'Sent', cls: 'text-blue-300' };
}

export type MetaLead = {
  id: string;
  createdTime: string;
  fullName: string;
  email: string;
  phone: string;
  country: string;
  formName: string;
  campaignName: string;
  adName: string;
  platform: string;
  isOrganic: boolean;
  answers: Array<{ question: string; answer: string }>;
  source: 'meta_sync' | 'csv_import';
  status: LeadStatus;
  interests: LeadInterest[];
  notes: string;
  whatsappAt: string | null;
  meetingAt: string | null;
  emails: LeadEmail[];
};

type Template = { subject: string; body: string; updatedAt: string | null; updatedBy: string | null };
type SyncInfo = { configured: boolean; lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; lastAdded: number; forms: number };
type AutoEmail = { enabled: boolean; since: string | null };

const STATUS: Record<LeadStatus, { label: string; cls: string }> = {
  new: { label: 'New', cls: 'bg-slate-500/20 text-slate-200 border-slate-400/30' },
  contacted: { label: 'Emailed', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/30' },
  interested: { label: 'Interested', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  meeting: { label: 'Zoom booked', cls: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
  samples: { label: 'Samples sent', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' },
  won: { label: 'Won', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  not_fit: { label: 'Not a fit', cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
};

const INTERESTS: Record<LeadInterest, string> = {
  gelitup_distribution: 'GEL.IT.UP distribution',
  private_label_full: 'Full-service private label',
  bulk: 'Bulk',
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const waLink = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '')}`;

function firstName(fullName: string) {
  return fullName.replace(/[•|/].*$/, '').trim().split(/\s+/)[0] || 'there';
}

function fill(text: string, lead: MetaLead, whatsapp: string) {
  const vars: Record<string, string> = {
    first_name: firstName(lead.fullName),
    full_name: lead.fullName,
    form_name: lead.formName || 'Facebook',
    country: lead.country,
    whatsapp: whatsapp.replace(/^\+30(\d{3})(\d{3})(\d{4})$/, '+30 $1 $2 $3'),
    // shown as they will look in the email; the server turns them back into the real links
    whatsapp_link: '[Chat on WhatsApp]',
    registration_link: '[Button: Complete your registration]',
  };
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => (k in vars ? vars[k] : m));
}

type Filter = 'all' | 'to_email' | LeadStatus;

export default function AdminMetaLeadsTab({ accessToken }: { accessToken: string | undefined }) {
  const [leads, setLeads] = useState<MetaLead[]>([]);
  const [template, setTemplate] = useState<Template | null>(null);
  const [defaultTemplate, setDefaultTemplate] = useState<{ subject: string; body: string } | null>(null);
  const [sync, setSync] = useState<SyncInfo | null>(null);
  const [autoEmail, setAutoEmail] = useState<AutoEmail | null>(null);
  const [whatsapp, setWhatsapp] = useState('');
  const [emailTracking, setEmailTracking] = useState(true);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [composeFor, setComposeFor] = useState<MetaLead | null>(null);
  const [draft, setDraft] = useState({ subject: '', body: '' });
  const [editingTemplate, setEditingTemplate] = useState(false);
  const [templateDraft, setTemplateDraft] = useState({ subject: '', body: '' });
  const fileRef = useRef<HTMLInputElement>(null);

  const call = useCallback(
    async (body?: Record<string, unknown>) => {
      const res = await fetch(getNetlifyFunctionUrl('admin-meta-leads'), {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || 'Something went wrong.');
      return data;
    },
    [accessToken],
  );

  const load = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const data = await call();
      setLeads(data.leads ?? []);
      setTemplate(data.template);
      setDefaultTemplate(data.defaultTemplate);
      setSync(data.sync);
      setAutoEmail(data.autoEmail);
      setWhatsapp(data.whatsapp);
      setEmailTracking(Boolean(data.emailTracking));

    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load leads.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, call]);

  useEffect(() => {
    load();
  }, [load]);

  const replaceLead = (lead: MetaLead) => setLeads((prev) => prev.map((l) => (l.id === lead.id ? lead : l)));

  async function update(lead: MetaLead, patch: Partial<Pick<MetaLead, 'status' | 'interests' | 'notes' | 'whatsappAt' | 'meetingAt'>>) {
    setBusy(lead.id);
    setError(null);
    try {
      const data = await call({ action: 'update', id: lead.id, patch });
      replaceLead(data.lead);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  function startEmail(lead: MetaLead) {
    if (!template) return;
    setComposeFor(lead);
    setDraft({ subject: fill(template.subject, lead, whatsapp), body: fill(template.body, lead, whatsapp) });
  }

  async function sendEmail() {
    if (!composeFor) return;
    setBusy(composeFor.id);
    setError(null);
    try {
      const data = await call({ action: 'send_email', id: composeFor.id, subject: draft.subject, body: draft.body });
      replaceLead(data.lead);
      setNotice(`Email sent to ${composeFor.email}.`);
      setComposeFor(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the email.');
    } finally {
      setBusy(null);
    }
  }

  async function runSync() {
    setBusy('sync');
    setError(null);
    try {
      const data = await call({ action: 'sync' });
      setLeads(data.leads ?? []);
      setSync(data.sync);
      setNotice(`Checked ${data.forms} Meta form(s): ${data.added} new lead(s)${data.emailed ? `, ${data.emailed} emailed automatically` : ''}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sync failed.');
      load();
    } finally {
      setBusy(null);
    }
  }

  async function toggleAutoEmail() {
    if (!autoEmail) return;
    setBusy('auto');
    try {
      const data = await call({ action: 'auto_email', enabled: !autoEmail.enabled });
      setAutoEmail(data.autoEmail);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the setting.');
    } finally {
      setBusy(null);
    }
  }

  async function importCsv(file: File) {
    setBusy('import');
    setError(null);
    try {
      const csv = await file.text();
      const data = await call({ action: 'import_csv', csv });
      setLeads(data.leads ?? []);
      setNotice(`Imported ${file.name}: ${data.found} lead(s) in the file, ${data.added} new.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed.');
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function saveTemplate(reset = false) {
    setBusy('template');
    setError(null);
    try {
      const data = reset ? await call({ action: 'reset_template' }) : await call({ action: 'save_template', ...templateDraft });
      setTemplate(data.template);
      setEditingTemplate(false);
      setNotice('Standard email saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the email.');
    } finally {
      setBusy(null);
    }
  }

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return leads.filter((l) => {
      if (filter === 'to_email' && (l.emails.length || !l.email)) return false;
      if (filter !== 'all' && filter !== 'to_email' && l.status !== filter) return false;
      if (!term) return true;
      return [l.fullName, l.email, l.phone, l.country, l.formName, l.campaignName, l.notes].join(' ').toLowerCase().includes(term);
    });
  }, [leads, filter, q]);

  const stats = useMemo(
    () => ({
      total: leads.length,
      week: leads.filter((l) => Date.now() - Date.parse(l.createdTime) < 7 * 86400000).length,
      toEmail: leads.filter((l) => l.email && !l.emails.length).length,
      interested: leads.filter((l) => ['interested', 'meeting', 'samples'].includes(l.status)).length,
      won: leads.filter((l) => l.status === 'won').length,
    }),
    [leads],
  );

  function exportCsv() {
    const cell = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Received', 'Name', 'Email', 'Phone', 'Country', 'Form', 'Campaign', 'Status', 'Interests', 'Emails sent', 'Last email', 'Delivered', 'Opened', 'WhatsApp', 'Zoom', 'Notes'];
    const body = shown.map((l) =>
      [when(l.createdTime), l.fullName, l.email, l.phone, l.country, l.formName, l.campaignName, STATUS[l.status].label,
        l.interests.map((i) => INTERESTS[i]).join('; '), String(l.emails.length), when(l.emails[l.emails.length - 1]?.sentAt ?? null),
        when(l.emails[l.emails.length - 1]?.deliveredAt ?? null), when(l.emails[l.emails.length - 1]?.openedAt ?? null),
        when(l.whatsappAt), when(l.meetingAt), l.notes].map(cell).join(','),
    );
    const blob = new Blob(['\uFEFF' + [head.map(cell).join(','), ...body].join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `meta-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const filters: Array<[Filter, string]> = [
    ['all', 'All'],
    ['to_email', 'Not emailed'],
    ['new', 'New'],
    ['contacted', 'Emailed'],
    ['interested', 'Interested'],
    ['meeting', 'Zoom booked'],
    ['samples', 'Samples sent'],
    ['won', 'Won'],
    ['not_fit', 'Not a fit'],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white">Meta Leads — Facebook & Instagram ads</h2>
          <p className="text-gray-400 text-sm mt-1 max-w-3xl">
            People who filled in a Leeukopf lead form on Facebook or Instagram. Kept apart from website registrations. New leads arrive automatically
            every 15 minutes and are sent the standard email asking them to complete the registration form.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && importCsv(e.target.files[0])} />
          <button onClick={() => fileRef.current?.click()} disabled={busy === 'import'}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800 text-gray-200 border border-cyan-500/20 disabled:opacity-40">
            <Upload size={16} /> Import Meta CSV
          </button>
          <button onClick={exportCsv} disabled={!shown.length}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800 text-gray-200 border border-cyan-500/20 disabled:opacity-40">
            <Download size={16} /> Export CSV
          </button>
          <button onClick={runSync} disabled={busy === 'sync' || !sync?.configured}
            title={sync?.configured ? 'Check Meta for new leads now' : 'Connect Meta first (see below)'}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-700 text-white disabled:opacity-50">
            <RefreshCw size={16} className={busy === 'sync' || loading ? 'animate-spin' : ''} /> Check Meta now
          </button>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-3">
        <div className={`p-4 rounded-xl border text-sm ${sync?.configured && !sync.lastError ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-200' : 'border-amber-500/30 bg-amber-500/5 text-amber-200'}`}>
          <div className="font-semibold mb-1">Automatic capture from Meta</div>
          {!sync?.configured && (
            <p>Not connected yet. Add a Meta access token as <code>META_LEADS_ACCESS_TOKEN</code> in Netlify → Environment variables, then redeploy. Until then, use “Import Meta CSV” (Leads Centre → Download leads).</p>
          )}
          {sync?.configured && (
            <p>
              Connected · checks every 15 minutes · last check {when(sync.lastRunAt)}
              {sync.lastOkAt && ` · ${sync.forms} form(s)`}
              {sync.lastError && <span className="block text-red-300 mt-1">Last error: {sync.lastError}</span>}
            </p>
          )}
        </div>
        <div className="p-4 rounded-xl border border-cyan-500/20 bg-slate-800/40 text-sm text-gray-300">
          <div className="flex items-center justify-between gap-3">
            <div className="font-semibold text-white">Automatic standard email</div>
            <button onClick={toggleAutoEmail} disabled={!autoEmail || busy === 'auto'}
              className={`px-3 py-1 rounded-full text-xs font-semibold ${autoEmail?.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-gray-300'}`}>
              {autoEmail?.enabled ? 'On' : 'Off'}
            </button>
          </div>
          <p className="mt-1">
            {autoEmail?.enabled
              ? `Every new lead since ${when(autoEmail.since)} gets the standard email (replies go to info@leeukopf.com) as soon as it arrives. Older leads: send by hand.`
              : 'Off: nothing is sent automatically. Send emails by hand below.'}
          </p>
          {!emailTracking && (
            <p className="mt-1 text-amber-300 text-xs">Delivered / opened dates are not connected yet (Resend webhook – see META_LEADS_SETUP.md). Sent dates are recorded.</p>
          )}
          <button onClick={() => { setTemplateDraft({ subject: template?.subject ?? '', body: template?.body ?? '' }); setEditingTemplate((v) => !v); }}
            className="mt-2 text-cyan-300 underline text-xs">{editingTemplate ? 'Close the standard email' : 'View / edit the standard email'}</button>
        </div>
      </div>

      {editingTemplate && (
        <div className="p-4 rounded-xl border border-cyan-500/20 bg-slate-900/60 space-y-3">
          <p className="text-xs text-gray-400">
            Placeholders: <code>{'{{first_name}}'}</code> <code>{'{{full_name}}'}</code> <code>{'{{form_name}}'}</code> <code>{'{{country}}'}</code>{' '}
            <code>{'{{registration_link}}'}</code> <code>{'{{whatsapp}}'}</code> <code>{'{{whatsapp_link}}'}</code>
            {template?.updatedAt && ` · last saved ${when(template.updatedAt)} by ${template.updatedBy}`}
          </p>
          <input value={templateDraft.subject} onChange={(e) => setTemplateDraft((d) => ({ ...d, subject: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm" placeholder="Subject" />
          <textarea value={templateDraft.body} onChange={(e) => setTemplateDraft((d) => ({ ...d, body: e.target.value }))} rows={18}
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm font-mono" />
          <div className="flex gap-2">
            <button onClick={() => saveTemplate()} disabled={busy === 'template'} className="px-4 py-2 rounded-lg bg-cyan-600 text-white text-sm">Save standard email</button>
            {defaultTemplate && (
              <button onClick={() => saveTemplate(true)} disabled={busy === 'template'} className="px-4 py-2 rounded-lg bg-slate-800 text-gray-300 text-sm border border-slate-600">
                Restore original text
              </button>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Stat label="Leads" value={stats.total} />
        <Stat label="Last 7 days" value={stats.week} />
        <Stat label="Not emailed yet" value={stats.toEmail} />
        <Stat label="Interested / Zoom / samples" value={stats.interested} />
        <Stat label="Won" value={stats.won} />
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        {filters.map(([f, label]) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium ${filter === f ? 'bg-cyan-600 text-white' : 'bg-slate-800/60 text-gray-300 border border-cyan-500/20'}`}>
            {label}
          </button>
        ))}
        <div className="relative ml-auto w-full sm:w-72">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, country, notes…"
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-sm" />
        </div>
      </div>

      {notice && <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-sm" onClick={() => setNotice(null)}>{notice}</div>}
      {error && <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-sm">{error}</div>}

      <div className="overflow-x-auto rounded-xl border border-slate-700">
        <table className="w-full text-sm text-left text-gray-200 min-w-[900px]">
          <thead className="bg-slate-800 text-gray-400 text-xs uppercase">
            <tr>
              <th className="px-4 py-3">Received</th>
              <th className="px-4 py-3">Lead</th>
              <th className="px-4 py-3">Country</th>
              <th className="px-4 py-3">Form</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {!loading && !shown.length && (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500">No leads here yet.</td></tr>
            )}
            {shown.map((l) => {
              const isOpen = open === l.id;
              const last = l.emails[l.emails.length - 1];
              return (
                <Fragment key={l.id}>
                  <tr className="border-t border-slate-700/70 hover:bg-slate-800/40">
                    <td className="px-4 py-3 whitespace-nowrap text-gray-400">{when(l.createdTime)}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{l.fullName || '—'}</div>
                      <div className="text-xs text-gray-400">{l.email || 'no email'} {l.phone && `· ${l.phone}`}</div>
                    </td>
                    <td className="px-4 py-3">{l.country || '—'}</td>
                    <td className="px-4 py-3 text-xs text-gray-300">{l.formName || '—'}{l.isOrganic && ' · organic'}</td>
                    <td className="px-4 py-3">
                      <select value={l.status} disabled={busy === l.id} onChange={(e) => update(l, { status: e.target.value as LeadStatus })}
                        className={`px-2 py-1 rounded-full border text-xs bg-transparent ${STATUS[l.status].cls}`}>
                        {(Object.keys(STATUS) as LeadStatus[]).map((s) => <option key={s} value={s} className="bg-slate-900 text-white">{STATUS[s].label}</option>)}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {last ? (
                        <div>
                          <span className={emailState(last).cls}>{emailState(last).label}</span>
                          <div className="text-gray-500">{last.automatic ? 'auto · ' : ''}sent {when(last.sentAt)}{l.emails.length > 1 && ` (${l.emails.length}×)`}</div>
                          {last.openedAt && <div className="text-gray-500">opened {when(last.openedAt)}</div>}
                        </div>
                      ) : (
                        <span className="text-amber-300">Not sent</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {l.email && (
                        <button onClick={() => startEmail(l)} title="Send the standard email"
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-600/80 text-white text-xs mr-2">
                          <Mail size={14} /> {l.emails.length ? 'Email again' : 'Send email'}
                        </button>
                      )}
                      <button onClick={() => setOpen(isOpen ? null : l.id)} className="p-1.5 rounded-lg bg-slate-800 text-gray-300">
                        {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="bg-slate-900/60">
                      <td colSpan={7} className="px-6 py-5">
                        <LeadDetails lead={l} busy={busy === l.id} onUpdate={(patch) => update(l, patch)} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {composeFor && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => busy !== composeFor.id && setComposeFor(null)}>
          <div className="w-full max-w-2xl bg-slate-900 border border-cyan-500/30 rounded-2xl p-6 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-white">Email {composeFor.fullName}</h3>
            <p className="text-xs text-gray-400">To {composeFor.email} · from Leeukopf Laboratories, replies go to info@leeukopf.com · you can change the text for this lead before sending · [Button: …] and [Chat on WhatsApp] become a real button and link in the email</p>
            <input value={draft.subject} onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm" />
            <textarea value={draft.body} onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))} rows={16}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm" />
            <div className="flex justify-end gap-2">
              <button onClick={() => setComposeFor(null)} disabled={busy === composeFor.id} className="px-4 py-2 rounded-lg bg-slate-800 text-gray-300 text-sm">Cancel</button>
              <button onClick={sendEmail} disabled={busy === composeFor.id || !draft.subject.trim() || !draft.body.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-700 text-white text-sm disabled:opacity-50">
                <Send size={14} /> {busy === composeFor.id ? 'Sending…' : 'Send email'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function LeadDetails({ lead, busy, onUpdate }: {
  lead: MetaLead;
  busy: boolean;
  onUpdate: (patch: Partial<Pick<MetaLead, 'interests' | 'notes' | 'whatsappAt' | 'meetingAt' | 'status'>>) => void;
}) {
  const [notes, setNotes] = useState(lead.notes);
  const [meeting, setMeeting] = useState(toLocalInput(lead.meetingAt));
  const [openEmail, setOpenEmail] = useState<number | null>(null);
  useEffect(() => setNotes(lead.notes), [lead.notes]);
  useEffect(() => setMeeting(toLocalInput(lead.meetingAt)), [lead.meetingAt]);

  const toggleInterest = (i: LeadInterest) =>
    onUpdate({ interests: lead.interests.includes(i) ? lead.interests.filter((x) => x !== i) : [...lead.interests, i] });

  return (
    <div className="grid lg:grid-cols-3 gap-6 text-sm">
      <div className="space-y-2">
        <h4 className="text-xs uppercase text-gray-500">Details from Meta</h4>
        <Row k="Name" v={lead.fullName} />
        <Row k="Email" v={lead.email ? <a className="text-cyan-300" href={`mailto:${lead.email}`}>{lead.email}</a> : '—'} />
        <Row k="Phone" v={lead.phone || '—'} />
        <Row k="Country" v={lead.country || '—'} />
        <Row k="Form" v={lead.formName || '—'} />
        {lead.campaignName && <Row k="Campaign" v={lead.campaignName} />}
        {lead.adName && <Row k="Ad" v={lead.adName} />}
        {lead.platform && <Row k="Platform" v={lead.platform} />}
        {lead.answers.map((a, i) => <Row key={i} k={a.question} v={a.answer} />)}
        <Row k="Added by" v={lead.source === 'meta_sync' ? 'Automatic Meta sync' : 'CSV import'} />
      </div>

      <div className="space-y-3">
        <h4 className="text-xs uppercase text-gray-500">Follow-up</h4>
        <div>
          <div className="text-gray-400 text-xs mb-1">Interested in</div>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(INTERESTS) as LeadInterest[]).map((i) => (
              <button key={i} disabled={busy} onClick={() => toggleInterest(i)}
                className={`px-3 py-1 rounded-full text-xs border ${lead.interests.includes(i) ? 'bg-cyan-600 text-white border-cyan-400' : 'border-slate-600 text-gray-300'}`}>
                {INTERESTS[i]}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {lead.phone && (
            <a href={waLink(lead.phone)} target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700/70 text-white text-xs">
              <MessageCircle size={14} /> Open WhatsApp
            </a>
          )}
          <button disabled={busy} onClick={() => onUpdate({ whatsappAt: lead.whatsappAt ? null : new Date().toISOString() })}
            className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-600 text-xs text-gray-300">
            {lead.whatsappAt ? `WhatsApp contacted ${when(lead.whatsappAt)} ✕` : 'Mark WhatsApp contacted'}
          </button>
        </div>
        <div>
          <div className="text-gray-400 text-xs mb-1 flex items-center gap-1"><Video size={13} /> Zoom meeting</div>
          <div className="flex gap-2">
            <input type="datetime-local" value={meeting} onChange={(e) => setMeeting(e.target.value)}
              className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white text-xs" />
            <button disabled={busy} onClick={() => onUpdate({ meetingAt: meeting ? new Date(meeting).toISOString() : null, ...(meeting && ['new', 'contacted', 'interested'].includes(lead.status) ? { status: 'meeting' as const } : {}) })}
              className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-600 text-xs text-gray-300">Save</button>
          </div>
        </div>
        <div>
          <div className="text-gray-400 text-xs mb-1">Notes</div>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4}
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-xs" placeholder="What they said, what you sent, next step…" />
          {notes !== lead.notes && (
            <button disabled={busy} onClick={() => onUpdate({ notes })} className="mt-1 px-3 py-1.5 rounded-lg bg-cyan-600 text-white text-xs">Save notes</button>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="text-xs uppercase text-gray-500">What we sent ({lead.emails.length})</h4>
        {!lead.emails.length && <p className="text-gray-500 text-xs">No emails sent yet.</p>}
        {[...lead.emails].reverse().map((m, idx) => (
          <div key={idx} className="rounded-lg border border-slate-700 p-2">
            <button onClick={() => setOpenEmail(openEmail === idx ? null : idx)} className="w-full text-left">
              <div className="text-xs text-white">{m.subject}</div>
              <div className="text-[11px] text-gray-400">{m.automatic ? 'automatic' : m.sentBy}</div>
            </button>
            <div className="mt-1 grid grid-cols-2 gap-x-2 text-[11px]">
              <span className="text-gray-500">Sent</span><span className="text-gray-200">{when(m.sentAt)}</span>
              <span className="text-gray-500">Delivered</span><span className="text-gray-200">{when(m.deliveredAt ?? null)}</span>
              <span className="text-gray-500">Opened</span><span className="text-gray-200">{when(m.openedAt ?? null)}{(m.openCount ?? 0) > 1 && ` (${m.openCount}×)`}</span>
              <span className="text-gray-500">Clicked</span><span className="text-gray-200">{when(m.clickedAt ?? null)}</span>
              {m.problem && <><span className="text-red-400">Problem</span><span className="text-red-300">{m.problem} {when(m.bouncedAt ?? m.complainedAt ?? null)}</span></>}
            </div>
            {openEmail === idx && <pre className="mt-2 whitespace-pre-wrap text-[11px] text-gray-300 font-sans">{m.body}</pre>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <span className="w-28 shrink-0 text-gray-500 text-xs">{k}</span>
      <span className="text-gray-200 text-xs break-all">{v}</span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="p-4 rounded-xl bg-slate-800/50 border border-cyan-500/20">
      <div className="text-2xl font-bold text-white">{value}</div>
      <div className="text-xs text-gray-400 mt-1">{label}</div>
    </div>
  );
}
