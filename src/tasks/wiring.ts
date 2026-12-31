// Builds the real pipeline: Docker sandbox, agent CLIs, git on the host, GitHub
// writer with the push token, and one sync per project that takes tasks from Linear or a GitHub board.

import { ensureImage } from '../agents/build-image.ts';
import { BoardClient } from '../board/client.ts';
import { BoardSync } from '../board/sync.ts';
import { ClaudeCodeRunner, CodexRunner, OpenCodeRunner, realExec, Sandbox, type AgentRunner } from '../agents/runner.ts';
import { agentFor, agentSettings, prScope, yourLogin, type AgentKind, type FactoryConfig, type ProjectConfig, baseBranchOf } from '../config.ts';
import { loadPolicy } from '../gate.ts';
import { readRules } from '../rules.ts';
import { readMemory } from '../memory.ts';
import { filePrClientFor } from '../hosts/github-enforce.ts';
import { GitHubWriter } from '../hosts/github.ts';
import type { GitHost } from '../hosts/host.ts';
import { Workspace } from '../git/workspace.ts';
import type { Ledger } from '../ledger.ts';
import { LinearClient } from '../linear/client.ts';
import { LinearSync } from '../linear/sync.ts';
import { CI_LOG_LINES, Pipeline } from './pipeline.ts';
import { feedbackFromPeople } from './pr-feedback.ts';
import { LocalCi } from '../ci/local.ts';
import { loadEnvFile } from '../env-file.ts';
import { hashText, TaskStore } from './store.ts';
import type { AgentRole } from './types.ts';

/** Where a project's tasks live outside Masna: Linear or a GitHub board. */
export type Tracker = LinearSync | BoardSync;

export interface TaskSystem {
  store: TaskStore;
  pipeline: Pipeline;
  trackerFor: (p: ProjectConfig) => Tracker | null;
}

export function createTaskSystem(
  cfg: FactoryConfig,
  ledger: Ledger,
  opts: { hostFor: (p: ProjectConfig) => GitHost; log: (m: string) => void },
): TaskSystem {
  const store = new TaskStore(ledger);
  // One sync per project, made again when its settings or its key change,
  // so settings saved on the dashboard and keys added to the home's .env work without a restart.
  const syncs = new Map<string, { sig: string; sync: Tracker | null }>();
  const policyOf = async (p: ProjectConfig) => {
    const host = opts.hostFor(p);
    const [loaded, defaultBranch] = await Promise.all([loadPolicy(p, host), baseBranchOf(p, host)]);
    return { policy: loaded.policy, defaultBranch };
  };
  const trackerFor = (p: ProjectConfig): Tracker | null => {
    const env = p.board?.tokenEnv ?? p.linear?.apiKeyEnv;
    if (!env) return null;
    if (!process.env[env]) {
      try {
        loadEnvFile(cfg.home); // the key may have been added to .env since the factory started
      } catch {
        // no readable .env: the key is simply not there
      }
    }
    const key = process.env[env];
    const sig = key ? `${env}:${p.board?.url ?? ''}:${hashText(key)}` : '';
    const had = syncs.get(p.id);
    if (had && had.sig === sig) return had.sync;
    const policy = async () => (await policyOf(p)).policy;
    const sync = !key
      ? null
      : p.board
        ? new BoardSync(p, store, new BoardClient({ token: key, boardUrl: p.board.url, apiUrl: p.apiUrl }), policy, opts.log)
        : new LinearSync(p, store, new LinearClient({ apiKey: key }), policy, opts.log);
    syncs.set(p.id, { sig, sync });
    return sync;
  };
  const sandboxFor = (p: ProjectConfig | undefined) => {
    const { image } = agentSettings(p ?? {});
    return new Sandbox(realExec, image, () => ensureImage(realExec, cfg, image, opts.log));
  };
  const runnerFor = (p: ProjectConfig, role: AgentRole, kind?: AgentKind): AgentRunner => {
    const sb = sandboxFor(p);
    const who = agentFor(p, role, kind ?? null);
    const Runner = { 'claude-code': ClaudeCodeRunner, codex: CodexRunner, opencode: OpenCodeRunner }[who.kind];
    return new Runner(sb, who.credentialEnv);
  };
  const pipeline = new Pipeline({
    store,
    cfg,
    runnerFor,
    // The image differs per project, but availability does not; run() is only used for repo commands.
    sandbox: {
      available: () => new Sandbox(realExec, 'unused').available(),
      run: (o) => {
        const p = cfg.projects.find((x) => o.workdir.includes(`/workspaces/${x.id}/`));
        return sandboxFor(p).run(o);
      },
    },
    workspace: new Workspace(realExec),
    localCi: new LocalCi(realExec),
    writerFor: (p, token) => new GitHubWriter({ apiUrl: p.apiUrl, repo: p.repo, token }),
    prState: async (p, n) => (await opts.hostFor(p).getPullRequest(n)).state,
    prBase: async (p, n) => (await opts.hostFor(p).getPullRequest(n)).baseRef,
    prMergeable: async (p, n) => {
      const host = opts.hostFor(p);
      return host.mergeable ? host.mergeable(n) : null;
    },
    ciFailures: async (p, sha) => {
      const host = opts.hostFor(p);
      return host.failingChecks ? host.failingChecks(sha, { logLines: CI_LOG_LINES }) : [];
    },
    // Only you (PRs scoped to yours), or people who can write to the repository, send Masna back to work on its PR.
    prFeedback: async (p, n, token, skipped) => {
      const gh = new GitHubWriter({ apiUrl: p.apiUrl, repo: p.repo, token });
      return feedbackFromPeople(await gh.reviewFeedback(n), { scope: prScope(cfg, p), you: yourLogin(cfg, p), owner: p.repo.split('/')[0], canWrite: (a) => gh.canWrite(a), skipped });
    },
    trackerFor,
    loadPolicy: policyOf,
    loadRules: async (p) => (await readRules(p, opts.hostFor(p)))?.text ?? null,
    loadMemory: async (p) => (await readMemory(p, opts.hostFor(p)))?.text ?? null,
    memoryClient: (p) => filePrClientFor(p),
    yourLogin: (p) => yourLogin(cfg, p),
    recheckPr: async (projectId, pr) => void (await ledger.enqueue(projectId, pr, 'gate', 'manual step')),
    enqueueLearn: async (projectId, taskId) => void (await ledger.enqueue(projectId, taskId, 'learn', 'task merged')),
    enqueue: async (taskId, delayMs = 0) => {
      const t = await store.get(taskId);
      if (t) await ledger.enqueue(t.project, taskId, 'task', `task ${t.state}`, delayMs);
    },
    log: opts.log,
  });
  return { store, pipeline, trackerFor };
}
