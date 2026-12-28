// An agent's saved conversation, kept between the runs of one stage of one task, so a follow-up (your
// notes on a plan, a retry after a timeout) goes to the agent that already read the code. A session is
// a folder on the host holding the conversation only, never settings or sign-ins: each run gets an
// empty config folder of its own with just that folder inside it.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentKind } from '../config.ts';

/** Past this long since a session's last turn its cached context is gone, so a new run costs less. */
export const SESSION_MAX_AGE_MS = 55 * 60_000;

/** The running totals an agent reports for a whole conversation. */
export interface SessionTotals {
  costUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
}

/** The session one run works in. */
export interface SessionUse {
  dir: string;
  /** Empty for a new Codex session, whose id Codex picks. */
  id: string;
  resume: boolean;
  /** What the session's totals were before this run. */
  prior: SessionTotals;
  onId?: (id: string) => void;
}

/** Where a container finds the agent's config folder, and in it the session. */
export const AGENT_DIR = '/masna/agent';
const LAYOUT: Record<AgentKind, { env: string; folder: string }> = {
  'claude-code': { env: 'CLAUDE_CONFIG_DIR', folder: 'projects' },
  codex: { env: 'CODEX_HOME', folder: 'sessions' },
  opencode: { env: 'XDG_DATA_HOME', folder: 'opencode' },
};

/** What the container of a run in a session needs; nothing for a run without one. */
export function sessionSandbox(agent: AgentKind, s: SessionUse | undefined) {
  if (!s) return { env: {} as Record<string, string>, tmpfs: [] as string[], mounts: [] as { host: string; container: string; readOnly: boolean }[] };
  const { env, folder } = LAYOUT[agent];
  fs.mkdirSync(s.dir, { recursive: true });
  return { env: { [env]: AGENT_DIR }, tmpfs: [AGENT_DIR], mounts: [{ host: s.dir, container: `${AGENT_DIR}/${folder}`, readOnly: false }] };
}

export function newSessionId(agent: AgentKind): string {
  if (agent === 'claude-code') return crypto.randomUUID();
  return agent === 'opencode' ? `ses_masna${crypto.randomBytes(10).toString('hex')}` : '';
}

const entries = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []);
const drop = (file: string) => fs.rmSync(file, { recursive: true, force: true });

/** Removes links and anything but the named plain files, all the way down. */
function keepOnly(dir: string, keep: (name: string) => boolean): void {
  for (const e of entries(dir)) {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) keepOnly(file, keep);
    else if (!e.isFile() || !keep(e.name)) drop(file);
  }
}

/**
 * Before a run in a saved session: leaves the conversation and takes out whatever else a run wrote
 * next to it (memory notes, logs, downloaded programs), so none of it reaches the next run.
 */
export function pruneSession(agent: AgentKind, dir: string): void {
  if (agent === 'opencode') {
    for (const e of entries(dir)) if (!e.isFile() || !/^opencode\.db(-wal|-shm)?$/.test(e.name)) drop(path.join(dir, e.name));
    return;
  }
  if (agent === 'codex') return keepOnly(dir, (n) => n.endsWith('.jsonl'));
  // Claude Code: <project>/<id>.jsonl, and a folder per id for what a conversation set aside.
  for (const project of entries(dir)) {
    const at = path.join(dir, project.name);
    if (!project.isDirectory()) {
      drop(at);
      continue;
    }
    for (const e of entries(at)) {
      const file = path.join(at, e.name);
      if (e.isFile() && e.name.endsWith('.jsonl')) continue;
      if (e.isDirectory() && /^[0-9a-f-]{36}$/.test(e.name)) keepOnly(file, () => true);
      else drop(file);
    }
  }
}

const hasFile = (dir: string, match: (name: string) => boolean): boolean =>
  entries(dir).some((e) => (e.isDirectory() ? hasFile(path.join(dir, e.name), match) : e.isFile() && match(e.name)));

/** Whether the conversation is there to be continued. */
export function hasSession(agent: AgentKind, dir: string, id: string): boolean {
  if (!id) return false;
  if (agent === 'opencode') return hasFile(dir, (n) => n === 'opencode.db');
  return hasFile(dir, (n) => (agent === 'codex' ? n.endsWith(`${id}.jsonl`) : n === `${id}.jsonl`));
}
