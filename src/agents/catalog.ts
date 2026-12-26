// The models each agent says it has, asked of the tools in the agents' image, so a new model shows
// up without a change to Masna. Asked with no sign-in and no network: the lists ship with the tools.
// The hand-written list (MODEL_CHOICES) is what shows until they have answered, and keeps older models.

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
}

export interface Detected {
  'claude-code': ModelChoice[];
  codex: ModelChoice[];
  /** Effort levels of Claude Code's aliases (`opus`, …). */
  aliases: Record<string, string[]>;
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

/** Claude Code's answer to the SDK's `initialize` request: its aliases and the model behind each. */
export function parseClaude(stdout: string): Pick<Detected, 'claude-code' | 'aliases'> {
  const models = lines(stdout).find((l) => l?.type === 'control_response')?.response?.response?.models;
  const out = new Map<string, ModelChoice>();
  const aliases: Record<string, string[]> = {};
  for (const m of Array.isArray(models) ? models : []) {
    const id = m?.resolvedModel;
    if (typeof m?.value !== 'string' || typeof id !== 'string' || !/^claude-[a-z0-9-]{1,60}$/.test(id)) continue;
    const efforts = words(m.supportedEffortLevels);
    if (m.value !== 'default' && efforts.length) aliases[m.value] = efforts;
    if (!out.has(id)) out.set(id, { id, name: claudeName(id), ...(efforts.length ? { efforts } : {}) });
  }
  return { 'claude-code': [...out.values()], aliases };
}

/** The reply to `model/list` from `codex app-server`. */
export function parseCodex(stdout: string): ModelChoice[] {
  const data = lines(stdout).find((l) => l?.id === 2)?.result?.data;
  return (Array.isArray(data) ? data : []).flatMap((m: any) => {
    if (m?.hidden || typeof m?.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(m.model) || /^claude-/i.test(m.model)) return [];
    const efforts = words((m.supportedReasoningEfforts ?? []).map((e: any) => e?.reasoningEffort));
    return [{ id: m.model, name: typeof m.displayName === 'string' ? m.displayName.slice(0, 60) : m.model, ...(efforts.length ? { efforts } : {}) }];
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
        const efforts = got.get(m.id)?.efforts ?? found.aliases[m.id];
        return efforts ? { ...m, efforts } : m;
      }),
    ];
  };
  return { 'claude-code': merge('claude-code'), codex: merge('codex'), opencode: written.opencode };
}

const CONTROL = JSON.stringify({ type: 'control_request', request_id: 'masna', request: { subtype: 'initialize' } }) + '\n';
const CODEX = [
  { id: 1, method: 'initialize', params: { clientInfo: { name: 'masna', version: '1' } } },
  { method: 'initialized' },
  { id: 2, method: 'model/list', params: {} },
].map((m) => JSON.stringify(m) + '\n').join('');

/** Asks the tools in one image. Null when neither answered. */
export async function askImage(exec: Exec, image: string): Promise<Detected | null> {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-models-'));
  try {
    const sb = new Sandbox(exec, image);
    const ask = (command: string[], input: string) => sb.run({ workdir, command, env: {}, timeoutMs: 60_000, network: false, input, readOnlyWorkdir: true });
    const claude = parseClaude((await ask(['claude', '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], CONTROL)).stdout);
    // Codex stops at the end of its input, so the input is held open while it answers.
    const codex = parseCodex((await ask(['sh', '-c', '(cat; sleep 8) | codex app-server'], CODEX)).stdout);
    return claude['claude-code'].length || codex.length ? { ...claude, codex } : null;
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
  }
}

const RETRY_MS = 60_000;

/** What each image answered, kept in the home folder and asked again when the image changes. */
export class ModelCatalog {
  private exec: Exec;
  private file: string;
  private log: (m: string) => void;
  private tried = new Map<string, number>();
  /** The last background look, for tests. */
  pending: Promise<void> = Promise.resolve();

  constructor(exec: Exec, home: string, log: (m: string) => void = console.error) {
    this.exec = exec;
    this.file = path.join(home, 'agent-models.json');
    this.log = log;
  }

  private read(): Record<string, { imageId: string; found: Detected }> {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return {};
    }
  }

  /** What is known now; looks again in the background, at most once a minute. */
  get(image: string): Detected | null {
    if (Date.now() - (this.tried.get(image) ?? 0) >= RETRY_MS) {
      this.tried.set(image, Date.now());
      this.pending = this.refresh(image).catch((e) => this.log(`models: could not ask ${image}: ${(e as Error).message}`));
    }
    return this.read()[image]?.found ?? null;
  }

  async refresh(image: string): Promise<void> {
    const r = await this.exec('docker', ['image', 'inspect', '-f', '{{.Id}}', image], { timeoutMs: 15_000 });
    const imageId = r.stdout.trim();
    if (r.code !== 0 || !imageId || this.read()[image]?.imageId === imageId) return;
    const found = await askImage(this.exec, image);
    if (!found) return;
    fs.writeFileSync(this.file, JSON.stringify({ ...this.read(), [image]: { imageId, found } }));
  }
}
