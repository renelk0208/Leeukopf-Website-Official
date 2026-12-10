/**
 * Keep Puppeteer's Chrome inside node_modules so Netlify's build cache
 * (which caches node_modules) keeps it between builds.
 * Used only by scripts/prerender-for-crawlers.mjs at build time.
 */
const { join } = require('path');

module.exports = {
  cacheDirectory: join(__dirname, 'node_modules', '.cache', 'puppeteer'),
};
