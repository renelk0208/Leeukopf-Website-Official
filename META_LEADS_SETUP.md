# Meta Leads (Facebook / Instagram lead ads)

Admin → **Meta Leads** tab. Kept separate from website registrations (stored in Netlify Blobs, store `meta-leads`).

## What it does
- `meta-leads-sync` runs every 15 minutes, pulls every lead from every lead form on the Leeukopf page
  (Thermitek Ltd / leeukopf_laboratories, page id 706697112526756) and adds the new ones.
- New leads get the **standard email** automatically from info@leeukopf.com (switch on/off in the tab;
  only leads that arrive after it was switched on are emailed automatically). The email asks them to
  complete the registration form and say whether they want GEL.IT.UP distribution, full-service private
  label or bulk. The text is editable in the tab.
- info@leeukopf.com gets a short "new Meta lead(s)" notification.
- Per lead: status, interests, notes, WhatsApp contacted, Zoom meeting date, and a log of every email sent.
- "Import Meta CSV" accepts the Leads Centre → Download leads file (backup / before the token is set).

## Connect Meta (one time)
1. Meta Business Settings → Users → **System users** → add (Admin) → **Assign assets**: the Leeukopf page
   (full control) and the Meta app you use.
2. **Generate token** for that system user, app = your Meta app, permissions:
   `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_ads`, `business_management`.
3. Page → Settings → **Leads access** (Business Settings → Integrations → Leads access): allow that system user / app.
4. Netlify → wwwleeukopfcom → Environment variables:
   - `META_LEADS_ACCESS_TOKEN` = the token
   - optional `META_LEADS_PAGE_ID` (default 706697112526756), `META_GRAPH_VERSION` (default v26.0)
   - `META_LEADS_SYNC=false` pauses the automatic check
5. Redeploy, then press **Check Meta now** in the tab.

## Email delivered / opened dates (Resend webhook)
1. Resend → **Webhooks → Add endpoint**
   - URL: `https://www.leeukopf.com/.netlify/functions/resend-webhook`
   - Events: `email.delivered`, `email.opened`, `email.clicked`, `email.bounced`, `email.complained`, `email.delivery_delayed`
2. Copy the endpoint's **signing secret** (`whsec_…`) → Netlify env var `RESEND_WEBHOOK_SECRET` → redeploy.
3. Resend → **Domains** → the sending domain → turn on **Open tracking** (and Click tracking).
Opens are an estimate: some email apps block or pre-load images, so "opened" can be missing or early.
