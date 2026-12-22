// Builds the real pipeline: Docker sandbox, agent CLIs, git on the host, GitHub
// writer with the push token, and one Linear sync per project that has Linear.

import { ClaudeCodeRunner, CodexRunner, OpenCodeRunner, realExec, Sandbox, type AgentRunner } from '../agents/runner.ts';
import { agentFor, agentSettings, prScope, yourLogin, type AgentKind, type FactoryConfig, type ProjectConfig } from '../config.ts';
import { loadPolicy } from '../gate.ts';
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

export interface TaskSystem {
  store: TaskStore;
  pipeline: Pipeline;
  linearFor: (p: ProjectConfig) => LinearSync | null;
}

export function createTaskSystem(
  cfg: FactoryConfig,
  ledger: Ledger,
  opts: { hostFor: (p: ProjectConfig) => GitHost; log: (m: string) => void },
): TaskSystem {
  const store = new TaskStore(ledger);
  // One sync per project, made again when Linear is switched on or off or its key changes,
  // so settings saved on the dashboard and keys added to the home's .env work without a restart.
  const syncs = new Map<string, { sig: string; sync: LinearSync | null }>();
  const policyOf = async (p: ProjectConfig) => {
    const host = opts.hostFor(p);
    const [loaded, defaultBranch] = await Promise.all([loadPolicy(p, host), host.getDefaultBranch()]);
    return { policy: loaded.policy, defaultBranch };
  };
  const linearFor = (p: ProjectConfig): LinearSync | null => {
    if (p.linear && !process.env[p.linear.apiKeyEnv]) {
      try {
        loadEnvFile(cfg.home); // the key may have been added to .env since the factory started
      } catch {
        // no readable .env: the key is simply not there
      }
    }
    const key = p.linear ? process.env[p.linear.apiKeyEnv] : undefined;
    const sig = p.linear && key ? `${p.linear.apiKeyEnv}:${hashText(key)}` : '';
    const had = syncs.get(p.id);
    if (had && had.sig === sig) return had.sync;
    const sync = p.linear && key ? new LinearSync(p, store, new LinearClient({ apiKey: key }), async () => (await policyOf(p)).policy, opts.log) : null;
    syncs.set(p.id, { sig, sync });
    return sync;
  };
  const runnerFor = (p: ProjectConfig, role: AgentRole, kind?: AgentKind): AgentRunner => {
    const sb = new Sandbox(realExec, agentSettings(p).image);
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
        return new Sandbox(realExec, agentSettings(p ?? {}).image).run(o);
      },
    },
    workspace: new Workspace(realExec),
    localCi: new LocalCi(realExec),
    writerFor: (p, token) => new GitHubWriter({ apiUrl: p.apiUrl, repo: p.repo, token }),
    prState: async (p, n) => (await opts.hostFor(p).getPullRequest(n)).state,
    prMergeable: async (p, n) => {
      const host = opts.hostFor(p);
      return host.mergeable ? host.mergeable(n) : null;
    },
    ciFailures: async (p, sha) => {
      const host = opts.hostFor(p);
      return host.failingChecks ? host.failingChecks(sha, { logLines: CI_LOG_LINES }) : [];
    },
    // Only you (PRs scoped to yours), or people who can write to the repository, send Masna back to work on its PR.
    prFeedback: async (p, n, token) => {
      const gh = new GitHubWriter({ apiUrl: p.apiUrl, repo: p.repo, token });
      return feedbackFromPeople(await gh.reviewFeedback(n), { scope: prScope(cfg, p), you: yourLogin(cfg), canWrite: (a) => gh.canWrite(a) });
    },
    linearFor,
    loadPolicy: policyOf,
    enqueue: async (taskId, delayMs = 0) => {
      const t = await store.get(taskId);
      if (t) await ledger.enqueue(t.project, taskId, 'task', `task ${t.state}`, delayMs);
    },
    log: opts.log,
  });
  return { store, pipeline, linearFor };
}
