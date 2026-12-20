// Runs inside the visual check's container (the Playwright image), after the app was started in the background.
// Waits for the app, then opens each view at phone and desktop width: follows its steps, measures the page
// and shoots it. Pictures and report.json go to CAPTURE_OUT.
// Inputs come from env: CAPTURE_PORT, CAPTURE_READY_PATH, CAPTURE_VIEWS (JSON list of { slug, path, steps }).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { measure } from './measure.mjs';

const require = createRequire(process.env.CAPTURE_MODULES || '/tmp/pw/');
const { chromium } = require('playwright-core');

const port = Number(process.env.CAPTURE_PORT);
const ready = process.env.CAPTURE_READY_PATH || '/';
const views = JSON.parse(process.env.CAPTURE_VIEWS || '[{"slug":"home","path":"/","steps":[]}]');
const out = process.env.CAPTURE_OUT || '/factory/out';
// localhost, not 127.0.0.1: dev servers such as Next.js refuse their scripts to other host names, and the page stays dead.
const base = `http://localhost:${port}`;
const WIDTHS = [[390, 844], [1280, 800]];
/** Taller pages are shot as the window shows them after the steps. */
const MAX_HEIGHT = 3000;
const STEP_MS = 5000;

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

/**
 * The first visible match; null when there is none in time. Names must match exactly: a near match
 * ("Edit budgets" for "Edit") would open the wrong screen and call it fine.
 */
async function visible(page, finders) {
  const until = Date.now() + STEP_MS;
  do {
    for (const all of finders) {
      for (let i = 0; i < Math.min(await all.count(), 10); i++) if (await all.nth(i).isVisible()) return all.nth(i);
    }
    await page.waitForTimeout(200);
  } while (Date.now() < until);
  return null;
}

async function follow(page, step) {
  if (step.click !== undefined) {
    const name = step.click;
    const roles = ['button', 'link', 'tab', 'menuitem', 'switch', 'checkbox', 'radio', 'option'];
    const el = await visible(page, [...roles.map((role) => page.getByRole(role, { name, exact: true })), page.getByLabel(name, { exact: true }), page.getByText(name, { exact: true })]);
    if (!el) throw new Error(`there is nothing called "${name}" to click`);
    await el.click({ timeout: STEP_MS });
  } else {
    const name = step.fill;
    const el = await visible(page, [page.getByLabel(name, { exact: true }), page.getByPlaceholder(name, { exact: true })]);
    if (!el) throw new Error(`there is no field called "${name}" to fill`);
    await el.fill(step.with, { timeout: STEP_MS });
  }
  await settle(page);
}

async function settle(page) {
  await page.waitForTimeout(400);
  await page.evaluate(() => document.fonts.ready.then(() => null));
}

async function open(browser, view, width, height) {
  const r = { slug: view.slug, width, start: [], problems: [] };
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  try {
    try {
      await page.goto(base + view.path, { waitUntil: 'networkidle', timeout: 30_000 });
    } catch {
      await page.goto(base + view.path, { waitUntil: 'load', timeout: 30_000 });
    }
    await settle(page);
    r.start = await page.evaluate(measure);
    for (const s of view.steps) await follow(page, s);
    r.problems = view.steps.length ? await page.evaluate(measure) : r.start;
    const tall = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.screenshot({ path: `${out}/${view.slug}-${width}.png`, fullPage: tall <= MAX_HEIGHT, animations: 'disabled' });
  } catch (e) {
    r.error = String(e?.message ?? e).split('\n')[0].slice(0, 200);
  } finally {
    await page.close();
  }
  return r;
}

await waitForApp();
const browser = await chromium.launch(process.env.CAPTURE_BROWSER ? { executablePath: process.env.CAPTURE_BROWSER } : {});
const results = [];
try {
  for (const view of views) for (const [width, height] of WIDTHS) results.push(await open(browser, view, width, height));
} finally {
  await browser.close();
  fs.writeFileSync(`${out}/report.json`, JSON.stringify({ views: results }));
}
// The app still runs in the background of this container; do not wait for it.
process.exit(0);
