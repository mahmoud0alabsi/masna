// Proof of work, part 3: before/after screenshots of the pages a UI change touches.
// Each side runs in one container from the screenshot image; failures come back as an error, never thrown.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExecResult, SandboxRun } from '../agents/runner.ts';
import { matches, type ScreenshotSettings } from '../policy.ts';

export const SHOT_WIDTHS = [390, 1280] as const;
export const MAX_SHOTS = 12;
export const MAX_SHOT_BYTES = 2 * 1024 * 1024;
const PLAYWRIGHT_CORE = 'playwright-core@1.55.0';
const CAPTURE = fileURLToPath(new URL('./capture.mjs', import.meta.url));

export interface Shot {
  page: string;
  width: (typeof SHOT_WIDTHS)[number];
  side: 'before' | 'after';
  /** Absolute host path of the PNG. */
  file: string;
}

/** Copies a working tree for a container: relative symlinks (node_modules/.bin, pnpm) stay relative. */
export function copyTree(from: string, to: string): void {
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
}

export const uiTouched = (files: string[], uiPaths: string[]): boolean => files.some((f) => matches(uiPaths, f));

/** Same rule as capture.mjs. */
export const pageSlug = (p: string): string => (p === '/' ? 'home' : p.replace(/^\//, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'home');

const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

export async function takeScreenshots(o: {
  sandbox: { run(o: SandboxRun): Promise<ExecResult> };
  before: string;
  after: string;
  out: string;
  settings: ScreenshotSettings;
  installCommand?: string;
  pages: string[];
}): Promise<{ shots: Shot[] } | { error: string }> {
  // Every page costs 4 images (2 widths, 2 sides); keep the pages that fit.
  const pages = (o.pages.length ? o.pages : ['/']).slice(0, MAX_SHOTS / 4);
  const deadline = Date.now() + o.settings.timeoutSeconds * 1000;
  const script = [
    ...(o.installCommand ? [`(${o.installCommand})`] : []),
    `npm install --prefix /tmp/pw --no-save --silent --no-audit --no-fund ${PLAYWRIGHT_CORE}`,
    `( sh -c ${q(o.settings.startCommand)} > /tmp/app.log 2>&1 & )`,
    'node /factory/capture.mjs',
  ].join(' && ');
  const shots: Shot[] = [];
  for (const side of ['before', 'after'] as const) {
    const left = deadline - Date.now();
    if (left <= 0) return { error: `timed out after ${o.settings.timeoutSeconds} s` };
    const outDir = path.join(o.out, side);
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    const r = await o.sandbox.run({
      workdir: side === 'before' ? o.before : o.after,
      command: ['sh', '-c', script],
      env: { CAPTURE_PAGES: JSON.stringify(pages), CAPTURE_PORT: String(o.settings.port), CAPTURE_READY_PATH: o.settings.readyPath },
      timeoutMs: left,
      network: true,
      image: o.settings.image,
      mounts: [
        { host: CAPTURE, container: '/factory/capture.mjs', readOnly: true },
        { host: outDir, container: '/factory/out', readOnly: false },
      ],
    });
    const tail = `${r.stdout}\n${r.stderr}`.trim().slice(-300);
    if (r.timedOut) return { error: `timed out after ${o.settings.timeoutSeconds} s (${side}). ${tail}` };
    if (r.code !== 0) return { error: `the ${side} run failed (exit ${r.code}): ${tail}` };
    let found = 0;
    for (const page of pages) {
      for (const width of SHOT_WIDTHS) {
        const file = path.join(outDir, `${pageSlug(page)}-${width}.png`);
        if (!fs.existsSync(file)) continue;
        found++;
        if (fs.statSync(file).size > MAX_SHOT_BYTES) continue;
        shots.push({ page, width, side, file });
      }
    }
    if (!found) return { error: `no screenshots were written (${side}). ${tail}` };
  }
  return { shots: shots.slice(0, MAX_SHOTS) };
}
