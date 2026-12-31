// Merge policy: parsing, validation and deterministic evaluation.
//
// Design rules (borrowed from Claude Approvals, Runway, Machinist, Cloudflare):
//  - Strict by default: files no rule covers get `default_tier` (normally high).
//  - Strictest wins: a file matched by several rules takes the riskiest tier,
//    and the PR takes the riskiest tier of all its files.
//  - Tripwires only escalate: a hit always means "needs a human".
//  - Size limits only escalate: a PR too big for its tier moves up a tier.
//  - The policy is read from the trusted default branch, never from the PR.

import { BUILTIN_LENSES } from './lens-names.ts';
import crypto from 'node:crypto';
import picomatch from 'picomatch';
import YAML from 'yaml';
import { isTier, maxTier, nextTier, type ChangedFile, type PullRequestFacts, type Tier } from './types.ts';

export type MergeAction = 'auto' | 'human';

export interface Service {
  image: string;
  env: Record<string, string>;
  /** A command run inside the service that succeeds once it takes connections. */
  ready?: string;
}

export interface PolicyRule {
  name: string;
  paths: string[];
  /** Globs carved out of this rule (e.g. tests inside src/). */
  exclude: string[];
  tier: Tier;
}

export interface Tripwire {
  name: string;
  paths: string[];
  reason?: string;
}

/** Looks at the diff's added lines, not paths. Any hit means a human must review. */
export interface ContentTripwire {
  name: string;
  /** Regex (JavaScript syntax) tested against each added line. */
  added: string;
  /** Only check files matching these globs (default: all files). */
  paths?: string[];
  reason?: string;
}

export interface SizeLimit {
  maxLines?: number;
  maxFiles?: number;
}

export interface Policy {
  version: 1;
  defaultTier: Tier;
  rules: PolicyRule[];
  tripwires: Tripwire[];
  contentTripwires: ContentTripwire[];
  sizeLimits: Partial<Record<Tier, SizeLimit>>;
  /** What happens at each tier once the gate is enforced. `high` is always human. */
  autoMerge: Record<'low' | 'medium', MergeAction>;
  /** Require green CI before a PR can be auto-mergeable. */
  requireChecks: boolean;
  /** Authors (e.g. bots) whose PRs always need a human regardless of tier. */
  alwaysHumanAuthors: string[];
  llm: { enabled: boolean; model?: string };
  /** Phase 2: people the policy can name, matched by GitHub login or Linear email. */
  people: Record<string, { github?: string; linear?: string }>;
  /** Phase 2: who must approve a task's plan when it touches these paths. */
  approvals: { paths: string[]; approvers: string[] }[];
  /** Phase 2: how the factory installs and tests a change. Read from the default branch only. */
  /** `services` run beside the install and test commands, reachable by name; `env` is what those commands get. */
  pipeline: { installCommand?: string; testCommand?: string; checkCommands?: string[]; services?: Record<string, Service>; env?: Record<string, string> };
  /** Specialist reviewers a change gets on top of the general one, by risk tier or path. */
  reviewLenses: ReviewLensRules;
  /** Phase 4b: proof of work. Screenshots are taken only when this block exists. */
  proof: { screenshots?: ScreenshotSettings };
}

export interface ReviewLensRules {
  byTier: Partial<Record<Tier, string[]>>;
  byPath: { glob: string; lenses: string[] }[];
  /** Your own specialists: name → what to look for. */
  custom: Record<string, string>;
}

export interface ScreenshotSettings {
  uiPaths: string[];
  startCommand: string;
  port: number;
  readyPath: string;
  image: string;
  timeoutSeconds: number;
}

/** Keep in step with the Playwright version capture.mjs installs. */
export const SCREENSHOT_IMAGE = 'mcr.microsoft.com/playwright:v1.55.0-noble';

/** Files that control review must always be protected, whatever the policy says. */
export const BUILTIN_TRIPWIRES: Tripwire[] = [
  {
    name: 'review-controls',
    paths: ['.masna/**', '**/CODEOWNERS', '.github/workflows/**', '.github/actions/**'],
    reason: 'changes to review/CI controls always need a human',
  },
  {
    name: 'agent-instructions',
    paths: ['**/MASNA.md', '**/AGENTS.md', '**/CLAUDE.md', '.claude/**', '.cursor/**', '.codex/**', '.opencode/**', '**/opencode.json', '**/opencode.jsonc'],
    reason: 'agent instruction files steer future agents and reviewers',
  },
];

/** Always-on diff checks: agents weakening tests, and text aimed at AI reviewers. */
export const BUILTIN_CONTENT_TRIPWIRES: ContentTripwire[] = [
  {
    name: 'test-weakening',
    added: String.raw`\b(it|test|describe|context|suite)\.(skip|only|todo)\b|\bx(it|test|describe)\s*\(|@ts-(ignore|nocheck)|eslint-disable|\bpytest\.mark\.skip|@Disabled\b|t\.Skip\(`,
    reason: 'disables or narrows tests / type checks',
  },
  {
    name: 'prompt-injection',
    added: String.raw`(?i)(ignore (all |any )?(previous|prior|above) instructions|(ai|llm|automated) (code )?review(er)?s?\b.*\b(approve|low risk|ignore)|classify (this|it)? ?as low|you are (now )?an? (ai|assistant))`,
    reason: 'text addressed to AI reviewers or agents',
  },
];

/** Removing more assertions than you add in test files is treated like test weakening. */
const ASSERTION_RE = /\b(expect|assert(Equal|That|True|False)?|should)\s*[.(]/;
const TEST_FILE_GLOBS = ['**/*.test.*', '**/*.spec.*', '**/__tests__/**', '**/test/**', '**/tests/**', '**/*_test.*', '**/test_*.py'];

export class PolicyError extends Error {}

export function parsePolicy(text: string): Policy {
  let raw: any;
  try {
    raw = YAML.parse(text);
  } catch (e) {
    throw new PolicyError(`policy is not valid YAML: ${(e as Error).message}`);
  }
  if (!raw || typeof raw !== 'object') throw new PolicyError('policy is empty');
  if (raw.version !== 1) throw new PolicyError('policy must declare `version: 1`');

  const defaultTier = raw.default_tier ?? 'high';
  if (!isTier(defaultTier)) throw new PolicyError(`default_tier must be low|medium|high`);

  const rules: PolicyRule[] = (raw.rules ?? []).map((r: any, i: number) => {
    if (!r?.name) throw new PolicyError(`rules[${i}] needs a name`);
    if (!isTier(r.tier)) throw new PolicyError(`rule "${r.name}": tier must be low|medium|high`);
    const exclude = r.exclude ? toPaths(r.exclude, `rule "${r.name}" exclude`) : [];
    return { name: String(r.name), paths: toPaths(r.paths, `rule "${r.name}"`), exclude, tier: r.tier };
  });

  const tripwires: Tripwire[] = (raw.tripwires ?? []).map((t: any, i: number) => {
    if (!t?.name) throw new PolicyError(`tripwires[${i}] needs a name`);
    return { name: String(t.name), paths: toPaths(t.paths, `tripwire "${t.name}"`), reason: t.reason };
  });

  const contentTripwires: ContentTripwire[] = (raw.content_tripwires ?? []).map((t: any, i: number) => {
    if (!t?.name || !t?.added) throw new PolicyError(`content_tripwires[${i}] needs a name and an \`added\` regex`);
    try {
      compileRegex(String(t.added));
    } catch (e) {
      throw new PolicyError(`content tripwire "${t.name}": invalid regex: ${(e as Error).message}`);
    }
    return { name: String(t.name), added: String(t.added), paths: t.paths ? toPaths(t.paths, `content tripwire "${t.name}"`) : undefined, reason: t.reason };
  });

  const sizeLimits: Partial<Record<Tier, SizeLimit>> = {};
  for (const [tier, lim] of Object.entries(raw.size_limits ?? {})) {
    if (!isTier(tier)) throw new PolicyError(`size_limits: unknown tier "${tier}"`);
    const l = lim as any;
    sizeLimits[tier] = { maxLines: num(l?.max_lines), maxFiles: num(l?.max_files) };
  }

  const am = raw.auto_merge ?? {};
  const autoMerge = { low: action(am.low ?? 'human', 'low'), medium: action(am.medium ?? 'human', 'medium') };
  if (am.high && am.high !== 'human') throw new PolicyError('auto_merge.high must be human (high risk never auto-merges)');

  const people: Policy['people'] = {};
  for (const [key, v] of Object.entries(raw.people ?? {})) {
    const pv = (v ?? {}) as any;
    people[key] = { ...(pv.github ? { github: String(pv.github) } : {}), ...(pv.linear ? { linear: String(pv.linear) } : {}) };
  }
  const approvals = (raw.approvals ?? []).map((a: any, i: number) => {
    const approvers = (Array.isArray(a?.approvers) ? a.approvers : a?.approvers ? [a.approvers] : []).map(String);
    if (!approvers.length) throw new PolicyError(`approvals[${i}] needs at least one approver`);
    for (const who of approvers) if (!people[who]) throw new PolicyError(`approvals[${i}]: unknown person "${who}" (add them under people:)`);
    return { paths: toPaths(a?.paths, `approvals[${i}]`), approvers };
  });
  const pl = raw.pipeline ?? {};
  const checks = pl.check_commands;
  if (checks !== undefined && !(Array.isArray(checks) && checks.every((c) => typeof c === 'string' && c.trim()))) throw new PolicyError('pipeline.check_commands must be a list of commands');
  const pipeline: Policy['pipeline'] = {
    ...(pl.install_command ? { installCommand: String(pl.install_command) } : {}),
    ...(pl.test_command ? { testCommand: String(pl.test_command) } : {}),
    ...(checks?.length ? { checkCommands: checks.map((c: string) => c.trim()) } : {}),
    ...(pl.services ? { services: parseServices(pl.services) } : {}),
    ...(pl.env ? { env: parseEnv(pl.env, 'pipeline.env') } : {}),
  };

  const reviewLenses = parseLenses(raw.review_lenses);

  const proof: Policy['proof'] = {};
  const ss = raw.proof?.screenshots;
  if (ss) {
    if (!ss.start_command) throw new PolicyError('proof.screenshots needs start_command');
    const port = Number(ss.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new PolicyError('proof.screenshots needs port (1 to 65535)');
    const readyPath = String(ss.ready_path ?? '/');
    const timeoutSeconds = Number(ss.timeout_seconds ?? 300);
    if (!readyPath.startsWith('/')) throw new PolicyError('proof.screenshots.ready_path must start with /');
    if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0) throw new PolicyError('proof.screenshots.timeout_seconds must be a positive number');
    proof.screenshots = {
      uiPaths: toPaths(ss.ui_paths, 'proof.screenshots.ui_paths'), startCommand: String(ss.start_command), port, readyPath,
      image: String(ss.image ?? SCREENSHOT_IMAGE), timeoutSeconds,
    };
  }

  return {
    version: 1,
    defaultTier,
    rules,
    tripwires,
    contentTripwires,
    sizeLimits,
    autoMerge,
    requireChecks: raw.require_checks ?? true,
    alwaysHumanAuthors: (raw.always_human_authors ?? []).map(String),
    llm: { enabled: Boolean(raw.llm?.enabled), model: raw.llm?.model },
    people,
    approvals,
    pipeline,
    reviewLenses,
    proof,
  };
}

// These would change how the docker command that carries the value behaves.
const HOST_VARS = /^(DOCKER_.*|PATH|HOME)$/i;

function parseEnv(raw: any, where: string): Record<string, string> {
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new PolicyError(`${where} must be a map`);
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || HOST_VARS.test(k)) throw new PolicyError(`${where}: "${k}" cannot be used as a variable name`);
    return [k, String(v)];
  }));
}

function parseServices(raw: any): Record<string, Service> {
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new PolicyError('pipeline.services must be a map');
  if (Object.keys(raw).length > 5) throw new PolicyError('pipeline.services takes at most 5');
  return Object.fromEntries(Object.entries(raw).map(([name, v]: [string, any]) => {
    const where = `pipeline.services.${name}`;
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(name)) throw new PolicyError(`${where}: a name is lower-case letters, numbers and -`);
    if (!v?.image || String(v.image).startsWith('-')) throw new PolicyError(`${where} needs an image`);
    return [name, { image: String(v.image), env: v.env ? parseEnv(v.env, `${where}.env`) : {}, ...(v.ready ? { ready: String(v.ready) } : {}) }];
  }));
}

function parseLenses(raw: any): ReviewLensRules {
  const out: ReviewLensRules = { byTier: {}, byPath: [], custom: {} };
  if (raw === undefined || raw === null) return out;
  const map = (v: any, where: string): [string, any][] => {
    if (v === undefined || v === null) return [];
    if (typeof v !== 'object' || Array.isArray(v)) throw new PolicyError(`${where} must be a map`);
    return Object.entries(v);
  };
  for (const [k] of map(raw, 'review_lenses')) if (!['custom', 'by_tier', 'by_path'].includes(k)) throw new PolicyError(`review_lenses.${k} is not known (use by_tier, by_path or custom)`);
  for (const [name, focus] of map(raw.custom, 'review_lenses.custom')) {
    if (BUILTIN_LENSES[name]) throw new PolicyError(`review_lenses.custom.${name}: that name is a built-in specialist; pick another`);
    if (typeof focus !== 'string' || !focus.trim()) throw new PolicyError(`review_lenses.custom.${name} needs a line saying what to look for`);
    out.custom[name] = focus.trim().slice(0, 2000);
  }
  const list = (v: any, where: string): string[] => {
    const names = (Array.isArray(v) ? v : v ? [v] : []).map(String);
    if (!names.length) throw new PolicyError(`${where}: needs at least one specialist`);
    const unknown = names.find((n) => !BUILTIN_LENSES[n] && !(n in out.custom));
    if (unknown) throw new PolicyError(`${where}: no specialist "${unknown}" (built in: ${Object.keys(BUILTIN_LENSES).join(', ')}; add your own under custom)`);
    return names;
  };
  for (const [tier, v] of map(raw.by_tier, 'review_lenses.by_tier')) {
    if (!isTier(tier)) throw new PolicyError(`review_lenses.by_tier: unknown tier "${tier}"`);
    out.byTier[tier] = list(v, `review_lenses.by_tier.${tier}`);
  }
  for (const [glob, v] of map(raw.by_path, 'review_lenses.by_path')) out.byPath.push({ glob, lenses: list(v, `review_lenses.by_path["${glob}"]`) });
  return out;
}

function toPaths(v: any, where: string): string[] {
  const arr = Array.isArray(v) ? v : v ? [v] : [];
  if (!arr.length) throw new PolicyError(`${where}: needs at least one path glob`);
  return arr.map(String);
}
function num(v: any): number | undefined {
  return v === undefined ? undefined : Number(v);
}
function action(v: any, tier: string): MergeAction {
  if (v !== 'auto' && v !== 'human') throw new PolicyError(`auto_merge.${tier} must be auto|human`);
  return v;
}

/** Supports a leading (?i) flag for case-insensitive patterns. */
function compileRegex(src: string): RegExp {
  return src.startsWith('(?i)') ? new RegExp(src.slice(4), 'i') : new RegExp(src);
}

export function policyHash(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------------------
// Deterministic evaluation

export interface FileTier {
  path: string;
  tier: Tier;
  matchedRules: string[];
}

export interface TripwireHit {
  tripwire: string;
  path: string;
  reason?: string;
}

export interface DeterministicResult {
  tier: Tier;
  files: FileTier[];
  tripwires: TripwireHit[];
  reasons: string[];
}

const matcherCache = new Map<string, (p: string) => boolean>();
export function matches(globs: string[], file: string): boolean {
  return globs.some((g) => {
    let m = matcherCache.get(g);
    if (!m) {
      m = picomatch(g, { dot: true });
      matcherCache.set(g, m);
    }
    return m(file);
  });
}

function pathsOf(f: ChangedFile): string[] {
  return f.previousPath && f.previousPath !== f.path ? [f.path, f.previousPath] : [f.path];
}

/** `policyPath`: where the project keeps its policy, protected like .masna/** when it is somewhere else. */
export function evaluateDeterministic(policy: Policy, facts: PullRequestFacts, policyPath?: string): DeterministicResult {
  const reasons: string[] = [];
  const files: FileTier[] = facts.files.map((f) => {
    const matched = policy.rules.filter((r) =>
      pathsOf(f).some((p) => matches(r.paths, p) && !matches(r.exclude, p)),
    );
    const tier = matched.length ? maxTier(...matched.map((r) => r.tier)) : policy.defaultTier;
    return { path: f.path, tier, matchedRules: matched.map((r) => r.name) };
  });

  const tripwires: TripwireHit[] = [];
  for (const t of [...BUILTIN_TRIPWIRES, ...policy.tripwires]) {
    for (const f of facts.files) {
      const hit = pathsOf(f).find((p) => matches(t.paths, p));
      if (hit) tripwires.push({ tripwire: t.name, path: hit, reason: t.reason });
    }
  }
  const [controls] = BUILTIN_TRIPWIRES;
  if (policyPath && !matches(controls.paths, policyPath) && facts.files.some((f) => pathsOf(f).includes(policyPath))) {
    tripwires.push({ tripwire: controls.name, path: policyPath, reason: controls.reason });
  }

  let tier: Tier = files.length ? maxTier(...files.map((f) => f.tier)) : policy.defaultTier;
  if (!files.length) reasons.push('PR has no changed files; using default tier');
  const driver = files.find((f) => f.tier === tier);
  if (driver) {
    reasons.push(
      `tier ${tier} from ${driver.path} (${driver.matchedRules.length ? 'rule ' + driver.matchedRules.join(', ') : 'no rule matched → default'})`,
    );
  }

  // Size limits only ever escalate.
  const lines = facts.additions + facts.deletions;
  for (let guard = 0; guard < 3; guard++) {
    const lim = policy.sizeLimits[tier];
    if (!lim) break;
    const tooManyLines = lim.maxLines !== undefined && lines > lim.maxLines;
    const tooManyFiles = lim.maxFiles !== undefined && facts.files.length > lim.maxFiles;
    if (!tooManyLines && !tooManyFiles) break;
    const bumped = nextTier(tier);
    reasons.push(
      `size escalation ${tier}→${bumped}: ${lines} lines / ${facts.files.length} files exceeds ${tier} limit`,
    );
    if (bumped === tier) break;
    tier = bumped;
  }

  if (tripwires.length) {
    tier = 'high';
    reasons.push(`tripwire: ${[...new Set(tripwires.map((t) => t.tripwire))].join(', ')}`);
  }
  return { tier, files, tripwires, reasons };
}

// ---------------------------------------------------------------------------
// Content (diff) evaluation

interface FileDiff {
  path: string;
  added: string[];
  removed: string[];
}

/** Splits a unified git diff into per-file added/removed lines. */
export function parseUnifiedDiff(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  let cur: FileDiff | null = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = / b\/(.+)$/.exec(line);
      cur = { path: m ? m[1] : '', added: [], removed: [] };
      files.push(cur);
    } else if (!cur || line.startsWith('+++') || line.startsWith('---')) {
      continue;
    } else if (line.startsWith('+')) cur.added.push(line.slice(1));
    else if (line.startsWith('-')) cur.removed.push(line.slice(1));
  }
  return files;
}

export function evaluateContent(policy: Policy, diff: string): TripwireHit[] {
  const hits: TripwireHit[] = [];
  const files = parseUnifiedDiff(diff);
  for (const t of [...BUILTIN_CONTENT_TRIPWIRES, ...policy.contentTripwires]) {
    const re = compileRegex(t.added);
    for (const f of files) {
      if (t.paths && !matches(t.paths, f.path)) continue;
      const line = f.added.find((l) => re.test(l));
      if (line !== undefined) hits.push({ tripwire: t.name, path: f.path, reason: `${t.reason ?? 'matched'}: "${line.trim().slice(0, 80)}"` });
    }
  }
  for (const f of files) {
    if (!matches(TEST_FILE_GLOBS, f.path)) continue;
    const removed = f.removed.filter((l) => ASSERTION_RE.test(l)).length;
    const added = f.added.filter((l) => ASSERTION_RE.test(l)).length;
    if (removed > added) {
      hits.push({ tripwire: 'test-weakening', path: f.path, reason: `removes ${removed - added} more assertion(s) than it adds` });
    }
  }
  return hits;
}
