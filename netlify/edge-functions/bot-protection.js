// Edge function: bot-protection
// Runs at CDN edge before the request hits the origin.
// Blocks headless browsers, scrapers, and high-volume bot traffic
// that inflates session counts with zero engagement.

// Bots that are allowed through (legitimate crawlers)
const ALLOWED_BOTS = [
  /googlebot/i,
  /google-inspectiontool/i,
  /adsbot-google/i,
  /bingbot/i,
  /slurp/i,           // Yahoo
  /duckduckbot/i,
  /baiduspider/i,
  /yandexbot/i,
  /facebookexternalhit/i,
  /facebot/i,
  /twitterbot/i,
  /linkedinbot/i,
  /whatsapp/i,
  /applebot/i,
  /semrushbot/i,
  /ahrefsbot/i,
  /mj12bot/i,
  /dotbot/i,
  /rogerbot/i,
  /screaming frog/i,
  // AI search / answer engines — must reach the site for AI visibility
  /oai-searchbot/i,
  /chatgpt-user/i,
  /gptbot/i,
  /perplexitybot/i,
  /perplexity-user/i,
  /claudebot/i,
  /claude-searchbot/i,
  /claude-user/i,
  /google-extended/i,
  /applebot-extended/i,
  /ccbot/i,
]

// Search engines and AI crawlers that get the prerendered HTML snapshot
// (built by scripts/prerender-for-crawlers.mjs into /_prerender/).
// Most AI crawlers do not run JavaScript, so without this they only see
// the page <title> and meta description. Real visitors always get the SPA.
const PRERENDER_BOTS = [
  /googlebot/i,
  /bingbot/i,
  /duckduckbot/i,
  /slurp/i,
  /yandexbot/i,
  /applebot/i,
  /oai-searchbot/i,
  /chatgpt-user/i,
  /gptbot/i,
  /perplexitybot/i,
  /perplexity-user/i,
  /claudebot/i,
  /claude-searchbot/i,
  /claude-user/i,
  /ccbot/i,
  /facebookexternalhit/i,
  /linkedinbot/i,
  /twitterbot/i,
]

/** Serve the prerendered snapshot for this path if one exists, else null. */
async function prerenderedResponse(request, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  let p = url.pathname.replace(/\/+$/, '')
  if (p === '') p = '/'
  if (p.includes('.')) return null
  const snapshotPath = p === '/' ? '/_prerender/index.html' : `/_prerender${p}/index.html`
  try {
    const res = await fetch(new URL(snapshotPath, url.origin), {
      headers: { 'user-agent': 'leeukopf-prerender-fetch' + ' '.repeat(10) },
    })
    if (!res.ok) return null
    const ct = res.headers.get('content-type') || ''
    if (!ct.includes('text/html')) return null
    return new Response(request.method === 'HEAD' ? null : res.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=0, must-revalidate',
        'Vary': 'User-Agent',
        'X-Prerendered': '1',
      },
    })
  } catch {
    return null
  }
}

// Patterns that indicate automated/headless traffic
const BOT_PATTERNS = [
  /headlesschrome/i,
  /phantomjs/i,
  /selenium/i,
  /puppeteer/i,
  /playwright/i,
  /webdriver/i,
  /python-requests/i,
  /python-urllib/i,
  /scrapy/i,
  /wget\//i,
  /curl\//i,
  /go-http-client/i,
  /java\//i,
  /libwww-perl/i,
  /lwp-trivial/i,
  /okhttp/i,
  /apache-httpclient/i,
  /axios\//i,
  /node-fetch/i,
  /got\//i,
  /httpclient/i,
  /zgrab/i,
  /masscan/i,
  /nmap/i,
  /nuclei/i,
  /nikto/i,
  /sqlmap/i,
]

// Countries generating suspicious zero-engagement traffic.
// Southeast Asia is the world's largest hub for click farms, scraper bots,
// and data-centre traffic. None of these are target markets for this business.
// SG: 60% of all sessions at 0.99% engagement — primary bot source
// VN, TH, MY, ID, PH, MM, KH, LA, BN: same data-centre ecosystem
const BLOCKED_GEO = new Set([
  'SG', // Singapore  — 60% of sessions, 0.99% engagement
  'VN', // Vietnam
  'TH', // Thailand
  'MY', // Malaysia
  'ID', // Indonesia
  'PH', // Philippines
  'MM', // Myanmar
  'KH', // Cambodia
  'LA', // Laos
  'BN', // Brunei
  'TW', // Taiwan   — frequent scraper/bot origin
  'HK', // Hong Kong — frequent scraper/bot origin
])

export default async (request, context) => {
  // Skip protection for Netlify function calls and static assets
  const url = new URL(request.url)
  if (
    url.pathname.startsWith('/.netlify/') ||
    url.pathname.startsWith('/_prerender/') ||
    // Site-ownership verification files (OpenAI Business Hub, Bing, Google)
    url.pathname.startsWith('/openai-business-profile-') ||
    url.pathname.match(/\.(css|js|png|jpg|jpeg|webp|svg|ico|woff|woff2|ttf|json|xml|txt)$/)
  ) {
    return context.next()
  }

  const ua = request.headers.get('user-agent') || ''
  const country = context.geo?.country?.code?.toUpperCase() || ''

  // Search engines / AI crawlers: serve the prerendered snapshot if we have one
  if (PRERENDER_BOTS.some((p) => p.test(ua))) {
    const snapshot = await prerenderedResponse(request, url)
    if (snapshot) return snapshot
  }

  // Allow known legitimate bots through unconditionally
  if (ALLOWED_BOTS.some((p) => p.test(ua))) {
    return context.next()
  }

  // Block empty or suspiciously short user agents
  if (ua.length < 20) {
    return new Response('Forbidden', { status: 403 })
  }

  // Block known bad bot user agents
  if (BOT_PATTERNS.some((p) => p.test(ua))) {
    return new Response('Forbidden', { status: 403 })
  }

  // Geo block: countries with 0% real engagement
  // Legitimate users from these countries are not in our target market
  if (BLOCKED_GEO.has(country)) {
    return new Response('Service not available in your region.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain' },
    })
  }

  return context.next()
}
