// The models each agent says it has, and what it runs when none is picked, asked of the tools in the
// agents' image, so a new model shows up without a change to Masna. The hand-written list
// (MODEL_CHOICES) is what shows until they have answered, and keeps older models.

import type { AgentDefault, AgentDefaults } from './kinds.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Sandbox, type Exec } from './runner.ts';
import type { AgentKind } from './kinds.ts';

export interface ModelChoice {
  id: string;
  name: string;
  /** The effort levels this model takes; absent when the tool did not say. */
  efforts?: string[];
  /** The effort the tool runs this model at when none is picked. */
  defaultEffort?: string;
}

/** The variables each tool signs in with: what a run of that agent gets, and nothing else. */
export interface AgentSignIns {
  claude: Record<string, string>;
  codex: Record<string, string>;
}

export interface Detected {
  'claude-code': ModelChoice[];
  codex: ModelChoice[];
  defaults: AgentDefaults;
}

const lines = (text: string): any[] =>
  text.split('\n').flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[a-z]{2,16}$/.test(x)) : []);

/** "claude-opus-5-6" as "Opus 5.6"; any other shape stays as written. */
export function claudeName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id;
}

const CLAUDE_ID = /^claude-[a-z0-9-]{1,60}$/;
/** An id without a context-window suffix such as `[1m]`. */
const bare = (id: unknown): string => (typeof id === 'string' ? id.replace(/\[[a-z0-9]+\]$/, '') : '');
const reply = (all: any[], request: string): any => all.find((l) => l?.type === 'control_response' && l.response?.request_id === request)?.response?.response;

/** Claude Code's answer to the SDK's `initialize` request: the model behind each of its choices. */
export function parseClaude(stdout: string): ModelChoice[] {
  const models = reply(lines(stdout), 'models')?.models;
  const out = new Map<string, ModelChoice>();
  for (const m of Array.isArray(models) ? models : []) {
    const id = bare(m?.resolvedModel);
    if (!CLAUDE_ID.test(id)) continue;
    const efforts = words(m.supportedEffortLevels);
    if (!out.has(id)) out.set(id, { id, name: claudeName(id), ...(efforts.length ? { efforts } : {}) });
  }
  return [...out.values()];
}

/** The answers to `get_settings`: the model and effort Claude Code would run, one per time it was asked. */
export function parseApplied(stdout: string): { model: string; effort: string | null }[] {
  return lines(stdout).flatMap((l) => {
    const a = l?.type === 'control_response' ? l.response?.response?.applied : undefined;
    const model = bare(a?.model);
    return CLAUDE_ID.test(model) ? [{ model, effort: words([a.effort])[0] ?? null }] : [];
  });
}

const codexReply = (stdout: string): any[] => {
  const data = lines(stdout).find((l) => l?.id === 2)?.result?.data;
  return Array.isArray(data) ? data : [];
};

/** The model `codex app-server` marks as the one it runs when none is picked. */
export function codexDefault(stdout: string): AgentDefault | undefined {
  const m = codexReply(stdout).find((x) => x?.isDefault === true);
  const found = m ? parseCodex(stdout).find((c) => c.id === m.model) : undefined;
  return found ? { model: found.id, name: found.name, effort: found.defaultEffort ?? null } : undefined;
}

/** The reply to `model/list` from `codex app-server`. */
export function parseCodex(stdout: string): ModelChoice[] {
  return codexReply(stdout).flatMap((m: any) => {
    if (m?.hidden || typeof m?.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(m.model) || /^claude-/i.test(m.model)) return [];
    const efforts = words((m.supportedReasoningEfforts ?? []).map((e: any) => e?.reasoningEffort));
    const defaultEffort = words([m.defaultReasoningEffort])[0];
    return [{ id: m.model, name: typeof m.displayName === 'string' ? m.displayName.slice(0, 60) : m.model, ...(efforts.length ? { efforts } : {}), ...(defaultEffort ? { defaultEffort } : {}) }];
  });
}

/** The hand-written list with what the tools reported: models it lacks come first. */
export function mergeChoices(written: Record<AgentKind, ModelChoice[]>, found: Detected | null): Record<AgentKind, ModelChoice[]> {
  if (!found) return written;
  const merge = (kind: 'claude-code' | 'codex') => {
    const got = new Map(found[kind].map((m) => [m.id, m]));
    const known = new Set(written[kind].map((m) => m.id));
    return [
      ...found[kind].filter((m) => !known.has(m.id)),
      ...written[kind].map((m) => {
        const x = got.get(m.id);
        return x ? { ...m, ...(x.efforts ? { efforts: x.efforts } : {}), ...(x.defaultEffort ? { defaultEffort: x.defaultEffort } : {}) } : m;
      }),
    ];
  };
  return { 'claude-code': merge('claude-code'), codex: merge('codex'), opencode: written.opencode };
}

const control = (request_id: string, subtype: string) => JSON.stringify({ type: 'control_request', request_id, request: { subtype } });
const CLAUDE = 'claude -p --input-format stream-json --output-format stream-json --verbose';
const CODEX = [
  { id: 1, method: 'initialize', params: { clientInfo: { name: 'masna', version: '1' } } },
  { method: 'initialized' },
  { id: 2, method: 'model/list', params: {} },
].map((m) => JSON.stringify(m) + '\n').join('');

/**
 * Asks the tools in one image, signed in as a run would be, in an empty folder. No model is called.
 * With a sign-in the container has the network, because what a plan runs by default comes from the
 * account; without one it has none. Null when neither tool answered.
 */
export async function askImage(exec: Exec, image: string, signIns: AgentSignIns, alsoAsk: string[] = []): Promise<Detected | null> {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-models-'));
  try {
    const sb = new Sandbox(exec, image);
    const ask = (command: string[], env: Record<string, string>, input: string) =>
      sb.run({ workdir, command, env, timeoutMs: 180_000, network: Object.keys(env).length > 0, input, readOnlyWorkdir: true });
    const first = (await ask(CLAUDE.split(' '), signIns.claude, `${control('models', 'initialize')}\n${control('settings', 'get_settings')}\n`)).stdout;
    const claude = parseClaude(first);
    const usual = parseApplied(first)[0];
    // The effort each model runs at, asked one model at a time in one container. Ids are arguments, never script.
    const ids = [...new Set([...claude.map((m) => m.id), ...alsoAsk.filter((id) => CLAUDE_ID.test(id))])];
    if (claude.length) {
      const loop = `for m in "$@"; do echo '${control('settings', 'get_settings')}' | ${CLAUDE} --model "$m"; done`;
      const each = parseApplied((await ask(['sh', '-c', loop, 'sh', ...ids], signIns.claude, '')).stdout);
      const efforts = new Map(each.flatMap((a) => (a.effort ? [[a.model, a.effort] as const] : [])));
      for (const id of ids) {
        const effort = efforts.get(id);
        if (!effort) continue;
        const known = claude.find((m) => m.id === id);
        if (known) known.defaultEffort = effort;
        else claude.push({ id, name: claudeName(id), defaultEffort: effort });
      }
    }
    // Codex stops at the end of its input, so the input is held open while it answers.
    const said = (await ask(['sh', '-c', '(cat; sleep 15) | codex app-server'], signIns.codex, CODEX)).stdout;
    const codex = parseCodex(said);
    const fallback = codexDefault(said);
    const defaults: AgentDefaults = {
      ...(usual ? { 'claude-code': { ...usual, name: claudeName(usual.model) } } : {}),
      ...(fallback ? { codex: fallback } : {}),
    };
    return claude.length || codex.length ? { 'claude-code': claude, codex, defaults } : null;
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
  }
}

const RETRY_MS = 60_000;
/** Accounts and plans change without the image changing. */
const STALE_MS = 24 * 60 * 60_000;

interface Entry {
  imageId: string;
  /** A fingerprint of the sign-ins asked with. */
  who: string;
  at: number;
  found: Detected;
}

const fingerprint = (s: AgentSignIns): string => crypto.createHash('sha256').update(JSON.stringify([s.claude, s.codex])).digest('hex').slice(0, 12);

/** What each image answered, kept in the home folder and asked again when the image or the sign-in changes, or daily. */
export class ModelCatalog {
  private exec: Exec;
  private file: string;
  private log: (m: string) => void;
  private alsoAsk: string[];
  private tried = new Map<string, number>();
  /** The last background look, for tests. */
  pending: Promise<void> = Promise.resolve();

  constructor(exec: Exec, home: string, log: (m: string) => void = console.error, alsoAsk: string[] = []) {
    this.exec = exec;
    this.file = path.join(home, 'agent-models.json');
    this.log = log;
    this.alsoAsk = alsoAsk;
  }

  private read(): Record<string, Entry> {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return {};
    }
  }

  /** What is known now; looks again in the background, at most once a minute. */
  get(image: string, signIns: AgentSignIns): Detected | null {
    const key = `${image} ${fingerprint(signIns)}`;
    if (Date.now() - (this.tried.get(key) ?? 0) >= RETRY_MS) {
      this.tried.set(key, Date.now());
      this.pending = this.refresh(image, signIns).catch((e) => this.log(`models: could not ask ${image}: ${(e as Error).message}`));
    }
    const found = this.read()[key]?.found;
    return found?.defaults ? found : null;
  }

  async refresh(image: string, signIns: AgentSignIns): Promise<void> {
    const r = await this.exec('docker', ['image', 'inspect', '-f', '{{.Id}}', image], { timeoutMs: 15_000 });
    const imageId = r.stdout.trim();
    const who = fingerprint(signIns);
    const key = `${image} ${who}`;
    const had = this.read()[key];
    if (r.code !== 0 || !imageId || (had && had.imageId === imageId && Date.now() - had.at < STALE_MS)) return;
    const found = await askImage(this.exec, image, signIns, this.alsoAsk);
    if (!found) return;
    fs.writeFileSync(this.file, JSON.stringify({ ...this.read(), [key]: { imageId, who, at: Date.now(), found } }));
  }
}
