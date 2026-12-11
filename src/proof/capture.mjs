// Runs inside the screenshot container (the Playwright image), after the app was started in the background.
// Waits for the app, then shoots each page at phone and desktop width into /factory/out.
// Inputs come from env: CAPTURE_PORT, CAPTURE_READY_PATH, CAPTURE_PAGES (JSON list of paths).
import { createRequire } from 'node:module';

const require = createRequire('/tmp/pw/');
const { chromium } = require('playwright-core');

const port = Number(process.env.CAPTURE_PORT);
const ready = process.env.CAPTURE_READY_PATH || '/';
const pages = JSON.parse(process.env.CAPTURE_PAGES || '["/"]');
const base = `http://127.0.0.1:${port}`;
const WIDTHS = [[390, 844], [1280, 800]];

export const slug = (p) => (p === '/' ? 'home' : p.replace(/^\//, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'home');

async function waitForApp() {
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    try {
      const r = await fetch(base + ready);
      if (r.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`the app did not answer on port ${port} at ${ready} within 120 s`);
}

await waitForApp();
const browser = await chromium.launch();
try {
  for (const p of pages) {
    for (const [width, height] of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height } });
      try {
        await page.goto(base + p, { waitUntil: 'networkidle', timeout: 30_000 });
      } catch {
        await page.goto(base + p, { waitUntil: 'load', timeout: 30_000 });
      }
      await page.screenshot({ path: `/factory/out/${slug(p)}-${width}.png` });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
