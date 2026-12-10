#!/usr/bin/env node
/**
 * prerender-for-crawlers.mjs
 *
 * Runs after `vite build` + `inject-route-meta.cjs`.
 *
 * AI crawlers (ChatGPT / OAI-SearchBot, PerplexityBot, ClaudeBot, ...) do not
 * execute JavaScript, so on a React SPA they only ever see <title> and the
 * meta description. This script opens every route in src/config/seo-routes.json
 * in headless Chrome, waits for React to render, and saves the rendered page
 * body into dist/_prerender/<route>/index.html (with the route-specific meta
 * already injected by inject-route-meta.cjs).
 *
 * The bot-protection edge function serves these files ONLY to known search
 * engine and AI crawler user agents. Real visitors always get the normal SPA.
 *
 * This step is deliberately NON-FATAL: if Chrome cannot start or a route
 * fails, the build still succeeds and crawlers simply get the SPA as before.
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, '_prerender');
const PORT = 4789;
const MIN_TEXT_CHARS = 200;

// Never let the prerender browser fire analytics / ad pixels.
const BLOCKED_HOSTS = [
  'googletagmanager.com',
  'google-analytics.com',
  'analytics.google.com',
  'doubleclick.net',
  'connect.facebook.net',
  'facebook.com/tr',
  'clarity.ms',
  'hotjar.com',
  // Third-party widgets (chat, embeds, booking) — not page content and they
  // keep connections open, which would slow the build down.
  'tawk.to',
  'elfsight',
  'calendly.com',
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
};

function log(msg) {
  console.log(`[prerender] ${msg}`);
}

/** Static server for dist/ with SPA fallback (same behaviour as Netlify). */
function startServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const candidates = [
      path.join(DIST, urlPath),
      path.join(DIST, urlPath, 'index.html'),
      path.join(DIST, 'index.html'),
    ];
    for (const file of candidates) {
      if (!file.startsWith(DIST)) continue;
      try {
        if (fs.statSync(file).isFile()) {
          res.writeHead(200, {
            'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
          });
          fs.createReadStream(file).pipe(res);
          return;
        }
      } catch {
        /* try next */
      }
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
}

function routeTemplate(route) {
  const file =
    route === '/' ? path.join(DIST, 'index.html') : path.join(DIST, route, 'index.html');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
}

function outFile(route) {
  return route === '/' ? path.join(OUT, 'index.html') : path.join(OUT, route, 'index.html');
}

async function autoScroll(page) {
  await page.evaluate(async () => {
    const step = 600;
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, 0);
  });
}

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    log('dist/index.html missing — skipping');
    return;
  }

  let puppeteer;
  try {
    puppeteer = (await import('puppeteer')).default;
  } catch (err) {
    log(`puppeteer not available (${err.message}) — skipping`);
    return;
  }

  const seoRoutes = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src', 'config', 'seo-routes.json'), 'utf8')
  );
  const routes = Object.keys(seoRoutes);

  fs.rmSync(OUT, { recursive: true, force: true });
  const server = await startServer();
  let browser;
  let ok = 0;
  const failed = [];

  try {
    browser = await puppeteer.launch({
      headless: true,
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    for (const route of routes) {
      const page = await browser.newPage();
      try {
        await page.setViewport({ width: 1280, height: 900 });
        await page.setRequestInterception(true);
        page.on('request', (req) => {
          const u = req.url();
          if (BLOCKED_HOSTS.some((h) => u.includes(h))) req.abort();
          else req.continue();
        });

        await page.goto(`http://127.0.0.1:${PORT}${route}`, {
          waitUntil: 'networkidle0',
          timeout: 30000,
        });
        await autoScroll(page);
        await new Promise((r) => setTimeout(r, 800));

        const { html, textLength, jsonLd } = await page.evaluate(() => {
          const root = document.getElementById('root');
          // Structured data that React adds at runtime (e.g. FAQPage schema).
          const jsonLd = Array.from(
            document.querySelectorAll('head script[type="application/ld+json"][id]')
          ).map((n) => n.outerHTML);
          if (!root) return { html: '', textLength: 0, jsonLd };
          const clone = root.cloneNode(true);
          clone.querySelectorAll('script, noscript, iframe').forEach((n) => n.remove());
          return { html: clone.innerHTML, textLength: (root.innerText || '').trim().length, jsonLd };
        });

        if (textLength < MIN_TEXT_CHARS) {
          failed.push(`${route} (only ${textLength} chars of text)`);
          continue;
        }

        const template = routeTemplate(route);
        let filled = template.replace(
          /<div id="root"><\/div>/,
          () => `<div id="root">${html}</div>`
        );
        if (filled === template) {
          failed.push(`${route} (no empty #root in template)`);
          continue;
        }

        if (jsonLd.length) {
          filled = filled.replace('</head>', () => `${jsonLd.join('\n')}\n</head>`);
        }

        const dest = outFile(route);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, filled);
        ok += 1;
      } catch (err) {
        failed.push(`${route} (${err.message.split('\n')[0]})`);
      } finally {
        await page.close().catch(() => {});
      }
    }
  } catch (err) {
    log(`browser failed to start (${err.message.split('\n')[0]}) — skipping`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }

  log(`✓ prerendered ${ok}/${routes.length} routes into dist/_prerender/`);
  if (failed.length) log(`skipped: ${failed.join('; ')}`);
}

main().catch((err) => {
  log(`unexpected error (${err.message}) — continuing build`);
});
