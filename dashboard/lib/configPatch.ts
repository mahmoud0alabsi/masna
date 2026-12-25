// The project Settings form saves once, from one bar. This turns the edited form into the patch the
// engine takes (only what changed) and the short list of changes the bar shows.

import type { SettingsView } from '@api/types.ts';

export type Config = SettingsView['config'];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const onOff = (v: boolean) => (v ? 'on' : 'off');

const WORDS: Record<string, string> = {
  mine: 'yours and the factory’s',
  all: 'every PR',
  observe: 'Observe',
  advisory: 'Advisory',
  enforce: 'Enforce',
  comment: 'a comment',
  check_run: 'a check run',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  app: 'the factory’s bot',
  token: 'a token',
  gate: 'Gate',
  reviews: 'Reviews',
  squash: 'squash',
  merge: 'merge commit',
  rebase: 'rebase',
  auto: 'revert for me',
  ask: 'open a revert PR',
  off: 'don’t watch',
};
const w = (v: unknown) => (typeof v === 'string' ? (WORDS[v] ?? v) : String(v));

interface Field {
  label: string;
  get: (c: Config) => unknown;
  /** How the value reads in the bar; absent: only the label is shown. */
  show?: (v: unknown) => string;
}

const FIELDS: Field[] = [
  { label: 'Pull requests', get: (c) => c.prs, show: (v) => (v === null ? 'default' : w(v)) },
  { label: 'Your GitHub username', get: (c) => c.githubLogin, show: (v) => (v === null ? 'the factory’s' : String(v)) },
  { label: 'Mode', get: (c) => c.mode, show: w },
  { label: 'Where verdicts go', get: (c) => c.advisoryChannel, show: w },
  { label: 'Task pipeline', get: (c) => c.pipeline, show: (v) => onOff(Boolean(v)) },
  { label: 'Toolchain', get: (c) => [c.agent.stack, c.agent.baseImage], show: (v) => String((v as [string | null, string | null])[1] ?? (v as [string | null])[0] ?? 'node') },
  { label: 'Builder', get: (c) => c.agent.runner, show: w },
  { label: 'Reviewer', get: (c) => c.agent.reviewer, show: w },
  { label: 'Time limit', get: (c) => c.agent.timeoutMinutes, show: (v) => `${v ?? 20} min` },
  { label: 'Unprotected branch', get: (c) => c.allowUnprotectedBranch, show: (v) => (v ? 'allowed' : 'not allowed') },
  { label: 'Merges as', get: (c) => [c.enforce.identity, c.enforce.tokenEnv], show: (v) => w((v as string[])[0]) },
  { label: 'Style', get: (c) => c.enforce.style ?? 'gate', show: w },
  { label: 'Delete branch after merge', get: (c) => c.deleteBranch, show: (v) => onOff(Boolean(v)) },
  { label: 'Merge method', get: (c) => c.enforce.mergeMethod ?? 'squash', show: w },
  { label: 'CI that must pass', get: (c) => c.enforce.ciChecks, show: (v) => ((v as string[]).length ? (v as string[]).join(', ') : 'none') },
  { label: 'When main breaks', get: (c) => c.enforce.revert ?? 'auto', show: w },
  { label: 'Watch time', get: (c) => c.enforce.revertWatchHours, show: (v) => `${v ?? 24} h` },
  { label: 'Linear', get: (c) => c.linear },
  { label: 'GitHub board', get: (c) => c.board },
];

/** One line per changed field, such as "Time limit 20 min → 30 min". */
export function configChanges(base: Config, c: Config): string[] {
  return FIELDS.filter((f) => !same(f.get(base), f.get(c))).map((f) => (f.show ? `${f.label} ${f.show(f.get(base))} → ${f.show(f.get(c))}` : f.label));
}

/** The patch for POST /api/projects/:id/config: only the parts that changed. */
export function configPatch(base: Config, c: Config): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  for (const k of ['mode', 'advisoryChannel', 'prs', 'pipeline', 'allowUnprotectedBranch', 'deleteBranch', 'githubLogin'] as const) if (!same(base[k], c[k])) p[k] = c[k];
  if (!same(base.agent, c.agent)) {
    p.agent = {
      // The toolchain only travels when it changed: saving it rebuilds the image.
      ...(same([c.agent.stack, c.agent.baseImage], [base.agent.stack, base.agent.baseImage]) ? {} : { stack: c.agent.stack, baseImage: c.agent.baseImage }),
      runner: c.agent.runner,
      reviewer: c.agent.reviewer,
      timeoutMinutes: c.agent.timeoutMinutes,
    };
  }
  if (!same(base.enforce, c.enforce)) {
    p.enforce = {
      identity: c.enforce.identity,
      ...(c.enforce.identity === 'token' ? { tokenEnv: c.enforce.tokenEnv ?? '' } : {}),
      style: c.enforce.style ?? 'gate',
      mergeMethod: c.enforce.mergeMethod ?? 'squash',
      revert: c.enforce.revert ?? 'auto',
      revertWatchHours: c.enforce.revertWatchHours,
      ciChecks: c.enforce.ciChecks,
    };
  }
  if (!same(base.linear, c.linear)) p.linear = c.linear;
  if (!same(base.board, c.board)) p.board = c.board;
  return p;
}
