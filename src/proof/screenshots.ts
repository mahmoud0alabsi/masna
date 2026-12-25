// The visual check: opens the screens a UI change touches, before and after the change, at phone and desktop
// width. Measures each for content that is cut off or sticks out, and takes the pictures the reviewer and the PR show.
// Each side runs in one container from the screenshot image; failures come back as an error, never thrown.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExecResult, SandboxRun } from '../agents/runner.ts';
import { matches, type ScreenshotSettings } from '../policy.ts';
import type { Finding, UiView } from '../tasks/types.ts';

export const SHOT_WIDTHS = [390, 1280] as const;
/** Views opened and measured. Only MAX_SHOTS / 4 of them are kept as pictures. */
export const MAX_VIEWS = 6;
export const MAX_SHOTS = 12;
export const MAX_SHOT_BYTES = 2 * 1024 * 1024;
const PLAYWRIGHT_CORE = 'playwright-core@1.55.0';
const CAPTURE = fileURLToPath(new URL('./capture.mjs', import.meta.url));
const MEASURE = fileURLToPath(new URL('./measure.mjs', import.meta.url));

export interface Shot {
  /** The view as people read it: its path, then what was clicked. */
  page: string;
  slug: string;
  width: (typeof SHOT_WIDTHS)[number];
  side: 'before' | 'after';
  /** Absolute host path of the PNG. */
  file: string;
}

/** Something on a screen that is cut off or sticks out, and was not there before the change. */
export interface VisualProblem {
  view: string;
  widths: number[];
  kind: 'cut-off' | 'sticks-out' | 'page-scrolls';
  /** The text or control, such as `button "Cancel"`. */
  what: string;
  /** The box it does not fit, such as `section.panel`. */
  box: string;
  /** By how many pixels, at the worst width. */
  over: number;
}

export interface VisualCheck {
  shots: Shot[];
  problems: VisualProblem[];
  /** Views that could not be opened, and why. */
  notes: string[];
  /** How many views were opened and measured. */
  checked: number;
}

/** Copies a working tree for a container: relative symlinks (node_modules/.bin, pnpm) stay relative. */
export async function copyTree(from: string, to: string, sandbox: { run(o: SandboxRun): Promise<ExecResult> }, platform: string = process.platform): Promise<void> {
  if (platform !== 'win32') return fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  // Windows cannot read the links a container made, so a container copies them.
  fs.mkdirSync(to, { recursive: true });
  const r = await sandbox.run({
    workdir: from, readOnlyWorkdir: true, command: ['cp', '-a', '/work/.', '/copy/'], env: {}, timeoutMs: 600_000, network: false,
    mounts: [{ host: to, container: '/copy', readOnly: false }],
  });
  if (r.code !== 0) throw new Error(`could not copy the working copy: ${r.stderr.trim().slice(0, 200)}`);
}

export const uiTouched = (files: string[], uiPaths: string[]): boolean => files.some((f) => matches(uiPaths, f));

export const pageSlug = (p: string): string => (p === '/' ? 'home' : p.replace(/^\//, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'home');

/** A view as people read it: `/goals`, or `/goals → Edit`. */
export const viewLabel = (v: UiView): string => [v.path, ...v.steps.flatMap((s) => ('click' in s ? [s.click] : []))].join(' → ');

/** A file name per view; two views of one page never share one. */
function slugs(views: UiView[]): string[] {
  const seen = new Set<string>();
  return views.map((v) => {
    const base = pageSlug(v.path);
    let slug = base;
    for (let i = 2; seen.has(slug); i++) slug = `${base}-view${i}`;
    seen.add(slug);
    return slug;
  });
}

interface RawProblem { key: string; kind: VisualProblem['kind']; what: string; box: string; over: number }
interface RawView { slug: string; width: number; start: RawProblem[]; problems: RawProblem[]; error?: string }

/** Reads what capture.mjs wrote. The app under test shares its container, so nothing in it is trusted to be well formed. */
function readReport(file: string): RawView[] | null {
  let v: any;
  try {
    v = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(v?.views)) return null;
  const text = (x: unknown) => String(x ?? '').replace(/[<>`|]/g, '').replace(/\s+/g, ' ').slice(0, 120);
  const list = (x: unknown): RawProblem[] =>
    (Array.isArray(x) ? x : [])
      .filter((p: any) => ['cut-off', 'sticks-out', 'page-scrolls'].includes(p?.kind) && Number.isFinite(p.over))
      .slice(0, 25)
      .map((p: any) => ({ key: String(p.key).slice(0, 120), kind: p.kind, what: text(p.what), box: text(p.box), over: Math.round(p.over) }));
  return v.views
    .filter((x: any) => typeof x?.slug === 'string' && SHOT_WIDTHS.includes(x.width))
    .map((x: any) => ({ slug: x.slug, width: x.width, start: list(x.start), problems: list(x.problems), ...(x.error ? { error: text(x.error) } : {}) }));
}

/** Problems the change brought: on a screen after it, and on no screen at that width before it. */
function newProblems(before: RawView[], after: RawView[], label: (slug: string) => string): VisualProblem[] {
  const out = new Map<string, VisualProblem>();
  for (const v of after) {
    const old = new Set(before.filter((b) => b.width === v.width).flatMap((b) => [...b.start, ...b.problems]).map((x) => x.key));
    // Measured as the page loaded and again after the steps; when the steps failed, the first still counts.
    for (const x of [...v.start, ...v.problems]) {
      if (old.has(x.key)) continue;
      const id = `${v.slug}|${x.key}`;
      const had = out.get(id);
      if (had) {
        if (!had.widths.includes(v.width)) had.widths.push(v.width);
        had.over = Math.max(had.over, x.over);
      } else out.set(id, { view: label(v.slug), widths: [v.width], kind: x.kind, what: x.what, box: x.box, over: x.over });
    }
  }
  return [...out.values()];
}

const KIND_WORDS: Record<VisualProblem['kind'], (p: VisualProblem) => string> = {
  'cut-off': (p) => `${p.what} is cut off by ${p.box} (${p.over}px hidden)`,
  'sticks-out': (p) => `${p.what} sticks out of ${p.box} by ${p.over}px`,
  'page-scrolls': (p) => `the page scrolls sideways by ${p.over}px${p.what === 'the page' ? '' : `; the widest thing on it is ${p.what}`}`,
};
export const problemText = (p: VisualProblem): string => `${KIND_WORDS[p.kind](p)}, at ${p.widths.join('px and ')}px wide`;

/** One finding per view, so one layout mistake reads as one problem. */
export function visualFindings(problems: VisualProblem[]): Finding[] {
  return [...new Set(problems.map((p) => p.view))].map((view) => {
    const here = problems.filter((p) => p.view === view);
    const more = here.length > 6 ? `; and ${here.length - 6} more` : '';
    return {
      severity: 'blocking', priority: 4,
      message: `Visual check: on ${view}, ${here.slice(0, 6).map(problemText).join('; ')}${more}. This was not so before the change. Make everything fit at phone (390px) and desktop (1280px) width.`,
    };
  });
}

const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

export async function takeScreenshots(o: {
  sandbox: { run(o: SandboxRun): Promise<ExecResult> };
  before: string;
  after: string;
  out: string;
  settings: ScreenshotSettings;
  installCommand?: string;
  views: UiView[];
}): Promise<VisualCheck | { error: string }> {
  const views = (o.views.length ? o.views : [{ path: '/', steps: [] }]).slice(0, MAX_VIEWS);
  const names = slugs(views);
  const label = (slug: string) => viewLabel(views[names.indexOf(slug)] ?? views[0]);
  const deadline = Date.now() + o.settings.timeoutSeconds * 1000;
  const script = [
    ...(o.installCommand ? [`(${o.installCommand})`] : []),
    `npm install --prefix /tmp/pw --no-save --silent --no-audit --no-fund ${PLAYWRIGHT_CORE}`,
    `( sh -c ${q(o.settings.startCommand)} > /tmp/app.log 2>&1 & )`,
    'node /factory/capture.mjs',
  ].join(' && ');
  // Docker mounts host paths, and when Masna itself runs in a container its source folder exists only
  // in there: copy the scripts next to the task's pictures, which are on a folder the host shares.
  const scripts = path.join(o.out, 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  for (const f of [CAPTURE, MEASURE]) fs.copyFileSync(f, path.join(scripts, path.basename(f)));
  const shots: Shot[] = [];
  const reports: Record<'before' | 'after', RawView[] | null> = { before: null, after: null };
  for (const side of ['before', 'after'] as const) {
    const left = deadline - Date.now();
    if (left <= 0) return { error: `timed out after ${o.settings.timeoutSeconds} s` };
    const outDir = path.join(o.out, side);
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    const r = await o.sandbox.run({
      workdir: side === 'before' ? o.before : o.after,
      command: ['sh', '-c', script],
      env: {
        CAPTURE_VIEWS: JSON.stringify(views.map((v, i) => ({ slug: names[i], path: v.path, steps: v.steps }))),
        CAPTURE_PORT: String(o.settings.port), CAPTURE_READY_PATH: o.settings.readyPath,
      },
      timeoutMs: left,
      network: true,
      image: o.settings.image,
      mounts: [
        { host: path.join(scripts, 'capture.mjs'), container: '/factory/capture.mjs', readOnly: true },
        { host: path.join(scripts, 'measure.mjs'), container: '/factory/measure.mjs', readOnly: true },
        { host: outDir, container: '/factory/out', readOnly: false },
      ],
    });
    const tail = `${r.stdout}\n${r.stderr}`.trim().slice(-300);
    if (r.timedOut) return { error: `timed out after ${o.settings.timeoutSeconds} s (${side}). ${tail}` };
    if (r.code !== 0) return { error: `the ${side} run failed (exit ${r.code}): ${tail}` };
    reports[side] = readReport(path.join(outDir, 'report.json'));
    if (!reports[side]) return { error: `the ${side} run wrote no measurements. ${tail}` };
    for (const [i, v] of views.entries()) {
      for (const width of SHOT_WIDTHS) {
        const file = path.join(outDir, `${names[i]}-${width}.png`);
        if (!fs.existsSync(file) || fs.statSync(file).size > MAX_SHOT_BYTES) continue;
        shots.push({ page: viewLabel(v), slug: names[i], width, side, file });
      }
    }
  }
  const after = reports.after!;
  const failed = after.filter((v) => v.error);
  const notes = [...new Set(failed.map((v) => `${label(v.slug)} could not be opened: ${v.error}`))];
  if (!after.length || failed.length === after.length) return { error: notes.join('; ') || 'no view was opened' };
  const problems = newProblems(reports.before!, after, label);
  // Every view costs 4 pictures (2 widths, 2 sides): keep the ones with problems first.
  const bad = new Set(problems.map((p) => p.view));
  const kept = names.map((slug) => ({ slug, bad: bad.has(label(slug)) })).sort((a, b) => Number(b.bad) - Number(a.bad)).slice(0, MAX_SHOTS / 4).map((x) => x.slug);
  return {
    shots: shots.filter((s) => kept.includes(s.slug)), problems, notes,
    checked: names.filter((n) => after.some((v) => v.slug === n && !v.error)).length,
  };
}
