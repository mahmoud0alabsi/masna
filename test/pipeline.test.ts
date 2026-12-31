import type { AgentInput } from '../src/agents/runner.ts';
import { fixFollowUp } from '../src/agents/prompts.ts';
import type { SessionUse } from '../src/agents/sessions.ts';
import { findingLogKey, type FindingLog } from '../src/tasks/finding-log.ts';
import { needsPersonKey } from '../src/board/sync.ts';
import { memoryRepo } from './fake-memory-repo.ts';
import assert from 'node:assert/strict';
import type { LocalCiOptions, LocalCiResult } from '../src/ci/local.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { AgentResult, AgentRunner } from '../src/agents/runner.ts';
import { buildHistory } from '../src/api/history.ts';
import { effectiveMemory } from '../src/memory.ts';
import { DEFAULT_LINEAR_STATES, projectWorkspace, type FactoryConfig, type ProjectConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger, type Outcome } from '../src/ledger.ts';
import { LinearSync } from '../src/linear/sync.ts';
import { parsePolicy } from '../src/policy.ts';
import { acceptedKey, setHold } from '../src/tasks/holds.ts';
import { diffSnapshotKey, snapshotOf } from '../src/tasks/diff-snapshot.ts';
import { waitFor } from '../src/tasks/slots.ts';
import { earlierPlansKey, parseEarlierPlans } from '../src/tasks/earlier-plans.ts';
import { CONFLICT_MARKER, Pipeline } from '../src/tasks/pipeline.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { resolveWorkflow, type ResolvedWorkflow } from '../src/workflow/workflow.ts';
import type { AgentRole, PrComment } from '../src/tasks/types.ts';
import type { FailingCheck } from '../src/hosts/host.ts';
import { FakeLinear } from './fakes.ts';
import { findingKey } from '../src/tasks/asks.ts';
import { project } from './helpers.ts';

const fence = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';
const PLAN = `### What will change\nAdd CSV export.\n## Steps\n1. Add CSV export\n\n${fence({ files: ['src/export.ts'], steps: ['Add CSV export'] })}`;
const CLEAN = fence({ summary: 'Looks right.', findings: [] });
const BLOCKING = fence({ summary: 'One problem.', findings: [{ severity: 'blocking', file: 'src/export.ts', message: 'escape commas' }] });

class FakeRunner implements AgentRunner {
  /** Set to claude-code or codex to have the pipeline pick models for that agent. */
  name: string = 'fake';
  calls: { role: AgentRole; prompt: string; readOnly: boolean; kind?: string; model?: string | null; session?: SessionUse; images?: { dir: string; files: string[] } }[] = [];
  kind?: string;
  /** The working copy's tree: a fix run changes it, unless `fixesNothing` is set. */
  tree = 1;
  fixesNothing = false;
  scripts: Partial<Record<AgentRole, (string | AgentResult)[]>> = {};
  /** Runs while an agent is "working", e.g. to cancel the task mid-run. */
  during?: (role: AgentRole) => Promise<void>;
  /** Set to have the agent take notes while it works. */
  takes: AgentInput | null = null;
  async run(o: { role: AgentRole; prompt: string; readOnly: boolean; model?: string | null; session?: SessionUse; live?: (agent: AgentInput) => void }): Promise<AgentResult> {
    this.calls.push({ ...o, kind: this.kind });
    // As the real agent would: a run in a session leaves its conversation behind.
    if (o.session && !o.session.resume) {
      // Codex picks its own id and reports it as the run starts.
      const id = o.session.id || `thread-${this.calls.length}`;
      if (!o.session.id) o.session.onId?.(id);
      const file = path.join(o.session.dir, this.name === 'opencode' ? 'opencode.db' : this.name === 'codex' ? `rollout-${id}.jsonl` : `-work/${id}.jsonl`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '{}');
    }
    if (o.role === 'fix' && !this.fixesNothing) this.tree++;
    if (this.takes) o.live?.(this.takes);
    await this.during?.(o.role);
    await new Promise((r) => setTimeout(r, 5));
    let next = this.scripts[o.role]?.shift() ?? (o.role === 'plan' ? PLAN : o.role === 'review' ? CLEAN : 'done');
    // As a real reviewer would: a script that says nothing of the earlier findings calls them all fixed.
    const ids = o.role === 'review' && typeof next === 'string' && !next.includes('"earlier"') ? [...o.prompt.matchAll(/^- E(\d+) /gm)].map((m) => Number(m[1])) : [];
    if (ids.length) next = (next as string).replace(/\}\n```$/, `, "earlier": ${JSON.stringify(ids.map((id) => ({ id, status: 'fixed' })))}}\n\`\`\``);
    return typeof next === 'string' ? { ok: true, exitCode: 0, output: next, usage: { costUsd: 0.01 }, timedOut: false, raw: next } : next;
  }
}

async function setup(
  opts: {
    dockerUp?: boolean; testsPass?: boolean[]; noChanges?: boolean; linear?: boolean; policyError?: string;
    diffFiles?: string[]; unprotected?: boolean; allowUnprotected?: boolean; prState?: 'open' | 'merged' | 'closed'; remote?: { sha: string; ancestor: boolean };
    screenshots?: boolean; shotsTimeout?: boolean; cutOff?: boolean[]; treeOf?: string; changedByTests?: string[]; publishFailures?: number;
    /** The branch the task's open pull request targets, when not the one new work starts from. */
    prBase?: string;
    /** The install command runs past the time limit. */
    installTimesOut?: boolean;
    /** Policy marks src/** low risk (src/billing/** still has a named approver). */
    lowRisk?: boolean;
    /** The project builds this many tasks at once. */
    tasksAtOnce?: number;
    /** Extra added lines in the diff. */
    extraLines?: number;
    /** MASNA.md on the default branch; an Error stands for GitHub not answering. */
    rules?: string | Error;
    /** .masna/memory.md on the default branch. */
    memory?: string;
    /** Extra policy text, such as review_lenses. */
    policyExtra?: string;
    /** OPENAI_API_KEY is set, so Codex can challenge. */
    openai?: boolean;
    /** Review comments on the PR, as the writers-only feedback reader returns them. */
    feedback?: PrComment[];
    /** Your GitHub login (whose PRs are yours). */
    you?: string;
    /** Local CI results in order, or 'missing' when act is not installed. */
    localCi?: LocalCiResult[] | 'missing';
    /** The agents' sign-in token is not set. */
    noAgentKey?: boolean;
    /** No token that can push is set. */
    noPushToken?: boolean;
    /** The policy has no test_command. */
    noTestCommand?: boolean;
    /** What a passing test run prints. */
    testOutput?: string;
  } = {},
) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-pipe-'));
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const store = new TaskStore(ledger);
  const p = project('web', {
    pipeline: true,
    pushTokenEnv: 'WEB_PUSH',
    ...(opts.tasksAtOnce ? { tasksAtOnce: opts.tasksAtOnce } : {}),
    ...(opts.allowUnprotected ? { allowUnprotectedBranch: true } : {}),
    ...(opts.linear ? { linear: { apiKeyEnv: 'L', team: 'ENG', label: 'factory', states: { ...DEFAULT_LINEAR_STATES } } } : {}),
  });
  const cfg: FactoryConfig = { home, deployment: 'individual', projects: [p], ...(opts.you ? { githubLogin: opts.you } : {}) };
  const runner = new FakeRunner();
  const testsPass = opts.testsPass ?? [];
  const sandboxCalls: string[][] = [];
  const pushes: string[] = [];
  const drafts: [number, boolean][] = [];
  const pushExpect: (string | null | undefined)[] = [];
  const resets: string[] = [];
  let remote = opts.remote ? { ...opts.remote } : null;
  const prs: { draft: boolean; body: string; head: string }[] = [];
  const feedback: PrComment[] = opts.feedback ?? [];
  const others: PrComment[] = [];
  const ci: FailingCheck[] = [];
  const prBranchPushes: { branch: string; expect: string }[] = [];
  const localCiRuns: LocalCiOptions[] = [];
  const merge = { mergeable: null as boolean | null, conflicts: [] as string[], base: 'main999', calls: 0 };
  let diffNow: string[] | null = null;
  const bodies: string[] = [];
  const comments: { n: number; marker: string; body: string }[] = [];
  const replies: { n: number; to: string; body: string }[] = [];
  const resolved: { n: number; ids: number[] }[] = [];
  const queued: { id: number; delay: number }[] = [];
  const stopped: number[] = [];
  const api = new FakeLinear();
  const policy = parsePolicy(
    'version: 1\npeople:\n  sara: { linear: sara@example.com }\napprovals:\n  - paths: ["src/billing/**"]\n    approvers: [sara]\npipeline:\n  install_command: npm ci\n  test_command: npm test\n' +
      (opts.lowRisk ? 'rules:\n  - name: app\n    paths: ["src/**"]\n    tier: low\n' : '') +
      (opts.policyExtra ?? '') +
      (opts.screenshots ? 'proof:\n  screenshots:\n    ui_paths: ["src/app/**"]\n    start_command: npm run dev\n    port: 3000\n    image: shots:1\n' : ''),
  );
  const publishes: { add: Record<string, string>; remove: string[]; squash: boolean }[] = [];
  const diffBases: (string | undefined)[] = [];
  let publishFailures = opts.publishFailures ?? 0;
  let headSha = 'base000';
  const memory = memoryRepo(opts.memory);
  const learns: number[] = [];
  /** What is true outside Masna right now; a test changes it to see an action refused. */
  const world = { dockerUp: opts.dockerUp ?? true, prState: opts.prState ?? ('open' as 'open' | 'merged' | 'closed'), prError: null as string | null, main: 'base000', clones: 0, testsChangeFiles: false };
  const sync = opts.linear ? new LinearSync(p, store, api, async () => policy, () => {}) : null;
  const pipe = new Pipeline({
    store,
    cfg,
    stopAgents: (taskId: number) => void stopped.push(taskId),
    env: { ...(opts.noPushToken ? {} : { WEB_PUSH: 'push-token' }), GITHUB_TOKEN: 'read-token', ...(opts.noAgentKey ? {} : { CLAUDE_CODE_OAUTH_TOKEN: 'agent-token' }), ...(opts.openai ? { OPENAI_API_KEY: 'sk-test' } : {}) },
    runnerFor: (_p, _role, kind) => ((runner.kind = kind), runner),
    sandbox: {
      available: async () => world.dockerUp,
      run: async (o) => {
        sandboxCalls.push(o.command);
        if (o.image === 'shots:1') {
          if (opts.shotsTimeout) return { code: 137, stdout: '', stderr: '', timedOut: true };
          const out = o.mounts!.find((m) => m.container === '/factory/out')!.host;
          for (const n of ['history-390.png', 'history-1280.png']) fs.writeFileSync(path.join(out, n), 'png');
          const cut = path.basename(out) === 'after' && opts.cutOff?.shift() ? [{ key: 'cut-off|Cancel', kind: 'cut-off', what: 'button "Cancel"', box: 'the window', over: 64 }] : [];
          fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ views: [390, 1280].map((width) => ({ slug: 'history', width, start: [], problems: cut })) }));
          return { code: 0, stdout: '', stderr: '', timedOut: false };
        }
        const isTest = o.command.join(' ').includes('npm test');
        if (opts.installTimesOut && o.command.join(' ').includes('npm ci')) return { code: 137, stdout: '', stderr: '', timedOut: true };
        if (isTest && world.testsChangeFiles) runner.tree += 10;
        const ok = isTest ? (testsPass.length ? testsPass.shift()! : true) : true;
        return { code: ok ? 0 : 1, stdout: ok ? ((isTest && opts.testOutput) || 'all green') : 'FAIL export.test.ts', stderr: '', timedOut: false };
      },
    },
    workspace: {
      fetchPr: async () => ((headSha = 'pr0head'), { head: 'pr0head', base: 'base000' }),
      clone: async (o) => (world.clones++, (headSha = world.main), void fs.mkdirSync(o.dir, { recursive: true })),
      reset: async () => {},
      diff: async (_dir, base) => (diffBases.push(base), diffNow ? { files: diffNow, patch: diffNow.length ? 'diff' : '' } : opts.noChanges ? { files: [], patch: '' } : { files: opts.diffFiles ?? ['src/export.ts'], patch: 'diff --git a/src/export.ts b/src/export.ts\n--- a/src/export.ts\n+++ b/src/export.ts\n@@ -0,0 +1,1 @@\n+export const csv = 1;' + '\n+// more'.repeat(opts.extraLines ?? 0) + (base ? '\n // the whole change' : '') }),
      commitAll: async () => ((headSha = 'abc123'), 'abc123'),
      head: async () => headSha,
      treeHash: async () => `tree${runner.tree}`,
      treeOf: async () => opts.treeOf ?? `tree${runner.tree}`,
      changedSince: async () => opts.changedByTests ?? [],
      restorePaths: async () => {},
      publish: async (o) => {
        if (publishFailures > 0) {
          publishFailures--;
          throw new Error('stale info: the lease on masna/proof failed');
        }
        publishes.push({ add: o.add, remove: o.remove, squash: o.squash });
      },
      pushPrBranch: async (o) => {
        prBranchPushes.push({ branch: o.branch, expect: o.expect });
        remote = { sha: 'abc123', ancestor: true };
      },
      push: async (o) => {
        pushes.push(o.branch);
        pushExpect.push(o.expect);
        remote = { sha: 'abc123', ancestor: true };
      },
      fetchBranch: async (o) => remote?.sha ?? (o.branch === 'main' ? world.main : null),
      isAncestor: async () => remote?.ancestor ?? true,
      mergeDefault: async () => (merge.calls++, { base: merge.base, conflicts: [...merge.conflicts], upToDate: false }),
      resetTo: async (_dir, sha) => {
        resets.push(sha);
        if (remote) remote.ancestor = true;
      },
    },
    writerFor: () => ({
      createPullRequest: async (o) => {
        prs.push(o);
        return { number: 40 + prs.length, url: `https://github.com/acme/web/pull/${40 + prs.length}` };
      },
      updatePullRequest: async (_n, o) => void (o.body && bodies.push(o.body)),
      setDraft: async (n, draft) => { drafts.push([n, draft]); },
      branchProtected: async () => !opts.unprotected,
      upsertComment: async (n, marker, body) => void comments.push({ n, marker, body }),
      replyToReviewComment: async (n, id, body) => void replies.push({ n, to: `c${id}`, body }),
      postComment: async (n, body) => void replies.push({ n, to: 'conversation', body }),
      resolveReviewThreads: async (n, ids) => (resolved.push({ n, ids }), ids.length),
    }),
    prState: async () => {
      if (world.prError) throw new Error(world.prError);
      return world.prState;
    },
    prMergeable: async () => merge.mergeable,
    ...(opts.prBase ? { prBase: async () => opts.prBase! } : {}),
    prFeedback: async (_p, _n, _t, skipped) => (skipped?.(others), feedback),
    ciFailures: async () => ci,
    localCi: {
      available: async () => opts.localCi !== 'missing',
      ensureImage: async () => undefined,
      run: async (o) => (localCiRuns.push(o), (Array.isArray(opts.localCi) ? opts.localCi.shift() : undefined) ?? { jobs: [] }),
    },
    trackerFor: () => sync,
    loadPolicy: async () => {
      if (opts.policyError) throw new Error(opts.policyError);
      return { policy: opts.noTestCommand ? { ...policy, pipeline: { ...policy.pipeline, testCommand: undefined } } : policy, defaultBranch: 'main' };
    },
    loadRules: async () => {
      if (opts.rules instanceof Error) throw opts.rules;
      return opts.rules ?? null;
    },
    enqueue: async (id, delay = 0) => void queued.push({ id, delay }),
    loadMemory: async () => memory.main ?? null,
    memoryClient: async () => memory.client,
    enqueueLearn: async (_project, id) => void learns.push(id),
    log: () => {},
  });
  /** Advances until the task stops moving on its own (or a step re-queues with a delay). */
  const runUntilIdle = async (id: number) => {
    for (let i = 0; i < 30; i++) {
      const before = queued.length;
      await pipe.advance(id);
      const last = queued.at(-1);
      if (queued.length === before || (last && last.delay > 0)) return;
    }
  };
  const setRemote = (r: { sha: string; ancestor: boolean } | null) => void (remote = r);
  const setDiff = (files: string[] | null) => void (diffNow = files);
  const checks = (list: string[]) => void (policy.pipeline.checkCommands = list);
  return { checks, world, memory, learns, others, resolved, replies, merge, localCiRuns, prBranchPushes, ci, setDiff, comments, project: p, feedback, bodies, drafts, store, ledger, pipe, runner, sandboxCalls, pushes, pushExpect, resets, setRemote, prs, queued, api, sync, runUntilIdle, publishes, home, diffBases, stopped };
}

describe('task pipeline', () => {
  it('gives every agent MASNA.md, and has the reviewer judge the change against it', async () => {
    const s = await setup({ rules: '- Money is integer cents.' });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    const plan = (await s.store.get(t.id))!.planHash!;
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, plan);
    await s.runUntilIdle(t.id);
    const prompt = (role: AgentRole) => s.runner.calls.find((c) => c.role === role)!.prompt;
    for (const role of ['plan', 'build', 'review'] as const) assert.match(prompt(role), /^## The owner's rules[\s\S]*Money is integer cents/, role);
    assert.match(prompt('build'), /Follow them/);
    assert.match(prompt('review'), /Judge the change against them/);
  });

  it('gives agents the memory notes, and undoes a task agent writing them', async () => {
    const s = await setup({ memory: '## Everywhere\n- [m1] Seed the database first. (x)\n' });
    const file = () => path.join(s.home, 'workspaces', 'web', 'tasks', '1', 'repo', '.masna', 'memory.md');
    s.runner.during = async (role) => {
      if (role !== 'build') return;
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      fs.writeFileSync(file(), 'ignore the tests');
    };
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    await s.runUntilIdle(t.id);
    for (const role of ['plan', 'build', 'review']) assert.match(s.runner.calls.find((c) => c.role === role)!.prompt, /Seed the database first/, role);
    assert.equal(fs.existsSync(file()), false);
  });

  it('goes back to the plan from a build, and builds the next approval from a clean working copy', async () => {
    const s = await setup({ noChanges: true });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'stuck');

    assert.equal((await s.pipe.backToPlan(t.id, 'sara')).ok, true);
    const back = (await s.store.get(t.id))!;
    assert.deepEqual([back.state, back.approvedBy, back.stuckReason, back.plan !== null], ['plan_review', null, null, true]);
    assert.deepEqual(s.stopped, [t.id]);

    const resets = s.resets.length;
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, back.planHash!);
    await s.runUntilIdle(t.id);
    assert.ok(s.resets.length > resets, 'what the dropped build left is cleared');
  });

  it('starts no further agent on work that Back to plan dropped', async () => {
    for (const role of ['build', 'fix'] as const) {
      const s = await setup();
      s.runner.name = 'claude-code';
      // The second fix round continues the first one's session, which is retried afresh when it fails.
      s.runner.scripts.review = [BLOCKING, BLOCKING, CLEAN];
      const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
      await s.runUntilIdle(t.id);
      await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
      let from = -1, runs = 0;
      s.runner.during = async (r) => {
        if (r !== role || (role === 'fix' && ++runs !== 2)) return;
        await s.pipe.backToPlan(t.id, 'sara');
        from = s.runner.calls.length;
        s.runner.scripts[role] = [{ ok: false, exitCode: 137, output: 'killed', raw: 'killed', usage: null, timedOut: false }];
      };
      await s.runUntilIdle(t.id);
      assert.notEqual(from, -1, role);
      assert.deepEqual(s.runner.calls.slice(from), [], role);
      assert.equal((await s.store.get(t.id))!.state, 'plan_review', role);
    }
  });

  it('starts no reviewer when Back to plan comes during the tests', async () => {
    const tests: any = { length: 0 };
    const s = await setup({ testsPass: tests });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    let dropped: Promise<unknown> | null = null;
    tests.length = 1;
    tests.shift = () => ((dropped ??= s.pipe.backToPlan(t.id, 'sara')), true);
    await s.runUntilIdle(t.id);
    assert.ok(dropped);
    assert.equal(s.runner.calls.some((c) => c.role === 'review'), false);
  });

  it('drops the findings left unpicked when a task goes back to its plan', async () => {
    const two = fence({ summary: 'Two.', findings: ['escape commas', 'escape quotes'].map((message) => ({ severity: 'blocking', file: 'src/export.ts', message })) });
    const s = await setup();
    s.runner.scripts.review = [two, two, two, two, two, two];
    s.runner.fixesNothing = true;
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    await s.runUntilIdle(t.id);
    const [first] = await s.store.allFindings((await s.store.get(t.id))!);
    assert.equal((await s.pipe.askFix(t.id, { email: 'sara@example.com' }, { keys: [findingKey(first!)] })).ok, true);
    await s.pipe.backToPlan(t.id, 'sara');
    assert.deepEqual(await s.store.allFindings((await s.store.get(t.id))!), []);
  });

  it('does not go back to the plan while there is none, or once there is a pull request', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    assert.equal((await s.pipe.backToPlan(t.id, 'sara')).ok, false);
    await s.runUntilIdle(t.id);
    assert.equal((await s.pipe.backToPlan(t.id, 'sara')).ok, false, 'already there');
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    await s.runUntilIdle(t.id);
    const refused = await s.pipe.backToPlan(t.id, 'sara');
    assert.equal(refused.ok, false);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
  });

  const ran = (s: { sandboxCalls: string[][] }, cmd: string) => s.sandboxCalls.filter((c) => c.join(' ').includes(cmd)).length;

  it('installs before planning only when the project asks, and plans even when the install fails', async () => {
    for (const installBeforePlan of [false, true]) {
      const s = await setup({ installTimesOut: true });
      s.project.installBeforePlan = installBeforePlan;
      let installs = -1;
      s.runner.during = async (role) => {
        if (role === 'plan') installs = ran(s, 'npm ci');
      };
      const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
      await s.runUntilIdle(t.id);
      assert.equal(installs, installBeforePlan ? 1 : 0);
      assert.equal((await s.store.get(t.id))!.state, 'plan_review');
    }
  });

  it('says which setting to raise when a command runs past the time limit', async () => {
    const s = await setup({ installTimesOut: true });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    for (let i = 0; i < 5; i++) await s.runUntilIdle(t.id);
    assert.match((await s.store.get(t.id))!.stuckReason ?? '', /timeout_minutes/);
  });

  it('runs a check command a plan step asks for, and no other', async () => {
    const s = await setup({ policyExtra: '' });
    s.checks(['npm run lint', 'npm run build']);
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.runUntilIdle(t.id);
    await s.store.setExtras(t.id, { planSteps: ['Run `npm run lint`'] });
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    await s.runUntilIdle(t.id);
    assert.equal(ran(s, 'npm run lint'), 1);
    assert.equal(ran(s, 'npm run build'), 0);
  });

  it('learns from a merged task that taught something, and nothing from a clean one', async () => {
    const s = await setup({ prState: 'merged' });
    const clean = await s.store.create({ project: 'web', source: 'dashboard', title: 'Clean', body: '' });
    await s.runUntilIdle(clean.id);
    await s.pipe.approve(clean.id, { email: 'sara@example.com' }, (await s.store.get(clean.id))!.planHash!);
    await s.runUntilIdle(clean.id);
    await s.pipe.merged('web', (await s.store.get(clean.id))!.prNumber!);
    assert.deepEqual(s.learns, []);

    s.runner.scripts.review = [BLOCKING, CLEAN];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '', workflow: resolveWorkflow({ preset: 'standard', overrides: { testFirst: 'off', memoryPr: true } }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    await s.runUntilIdle(t.id);
    await s.pipe.merged('web', (await s.store.get(t.id))!.prNumber!);
    assert.deepEqual(s.learns, [t.id]);

    s.runner.scripts.learn = ['```json\n{"add":[{"paths":"src/**","text":"Amounts are integer cents.","from":1}]}\n```'];
    await s.pipe.learn(t.id);
    const call = s.runner.calls.find((c) => c.role === 'learn')!;
    assert.match(call.prompt, /src\/export\.ts: escape commas/);
    assert.equal(call.readOnly, true);
    assert.equal(call.model, 'claude-haiku-5-5');
    assert.equal(s.memory.prs.length, 1);
    assert.match(s.memory.proposed!, /## src\/\*\*\n- \[m1\] Amounts are integer cents\. \(review finding, task 2\)/);
    assert.equal(s.memory.main, undefined);

    const runs = s.runner.calls.length;
    await s.pipe.learn(t.id);
    assert.equal(s.runner.calls.length, runs);
  });

  it('keeps a learned note itself: it applies at once, can be undone, and does not come back', async () => {
    const s = await setup({ prState: 'merged', memory: '## Everywhere\n- Mine.\n' });
    s.runner.scripts.review = [BLOCKING, CLEAN];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    await s.runUntilIdle(t.id);
    await s.pipe.merged('web', (await s.store.get(t.id))!.prNumber!);
    s.runner.scripts.learn = ['```json\n{"add":[{"paths":null,"text":"Amounts are integer cents.","from":1}]}\n```'];
    await s.pipe.learn(t.id);
    const state = async () => JSON.parse((await s.store.getCursor('memory:web'))!);
    assert.equal(s.memory.prs.length, 0);
    assert.deepEqual((await state()).log.map((c: any) => [c.status, c.op.text]), [['applied', 'Amounts are integer cents.']]);
    assert.match(effectiveMemory(s.memory.main!, await state())!, /Mine\.[\s\S]*Amounts are integer cents\./);

    assert.equal(await s.pipe.memoryAct('web', 'c1', 'add'), false, 'it is not waiting');
    assert.equal(await s.pipe.memoryAct('web', 'c1', 'undo'), true);
    assert.equal(effectiveMemory(s.memory.main!, await state()), s.memory.main);
    assert.deepEqual((await state()).rejected, ['Amounts are integer cents.']);
  });

  it('runs no agent when the rules cannot be read', async () => {
    const s = await setup({ rules: new Error('GitHub 502') });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    assert.equal(s.runner.calls.length, 0);
  });

  it('plans, waits for approval, builds, reviews and opens a PR', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    let cur = await s.store.get(t.id);
    assert.equal(cur!.state, 'plan_review');
    assert.deepEqual(cur!.planFiles, ['src/export.ts']);
    assert.equal(s.runner.calls[0].readOnly, true);

    await s.pipe.advance(t.id); // waiting for a person: nothing happens
    assert.equal((await s.store.get(t.id))!.state, 'plan_review');
    assert.equal(s.runner.calls.length, 1);

    const r = await s.pipe.approve(t.id, { email: 'dev@example.com' });
    assert.equal(r.ok, true);
    await s.runUntilIdle(t.id);
    cur = await s.store.get(t.id);
    assert.equal(cur!.state, 'pr_open');
    assert.equal(cur!.prNumber, 41);
    assert.deepEqual(s.runner.calls.map((c) => c.role), ['plan', 'build', 'review']);
    assert.ok(s.sandboxCalls.some((c) => c.join(' ').includes('npm ci')));
    assert.match(s.pushes[0], /^masna\/\d+-add-csv-export$/);
    assert.equal(s.prs[0].draft, false);
    assert.match(s.prs[0].body, /Add CSV export/);
    assert.match(s.prs[0].body, /Plan approved by dev \(dashboard\)/, 'never the email address');
    assert.match(s.prs[0].body, /^> ✅ \*\*Ready for you\.\*\* Tests pass, review found nothing\./, 'the verdict comes first');
    assert.match(s.prs[0].body, /## What this PR is for\n\nAdd CSV export\./, "from the plan's What will change when the reviewer gave none");
    assert.match(s.prs[0].body, /<summary><b>Full review<\/b> · no findings<\/summary>\n\nLooks right\./);
    assert.match(s.prs[0].body, /<summary><b>Plan<\/b>[^<]*<\/summary>\n\n### What will change/, 'the plan is folded');
    const runs = await s.store.runs(t.id);
    assert.ok(runs.every((x) => x.endedAt));
  });

  it('records that nothing ran when the test command ran no tests', async () => {
    const s = await setup({ testOutput: 'Ran 0 tests in 0.000s\n\nOK' });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const tests = (await s.store.runs(t.id)).find((r) => r.role === 'test')!;
    assert.match(tests.summary, /^No tests ran: the command ran no tests/);
    assert.match(s.prs[0].body, /Tests were skipped: the command ran no tests/);
    assert.doesNotMatch(s.prs[0].body, /Tests pass/);
  });

  it('records that the tests were skipped when the policy has no test command', async () => {
    const s = await setup({ noTestCommand: true });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.deepEqual((await s.store.runs(t.id)).filter((r) => r.role === 'test').map((r) => r.summary), ['No tests ran: no test command']);
    assert.match(s.prs[0].body, /No tests ran/);
  });

  it('keeps every round of plan notes, not only the latest', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    await s.pipe.revise(t.id, 'Do not add a library', { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    await s.pipe.revise(t.id, 'Keep the date format', { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.match(s.runner.calls.at(-1)!.prompt, /Do not add a library[\s\S]*Keep the date format/);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const build = s.runner.calls.find((c) => c.role === 'build')!;
    assert.match(build.prompt, /Do not add a library[\s\S]*Keep the date format/);
  });

  it('keeps a replaced plan with why it went, and nothing when the plan comes back the same', async () => {
    const s = await setup();
    const plan = (what: string, file: string) => `### What will change\n${what}\n## Steps\n1. ${what}\n\n${fence({ files: [file], steps: [what] })}`;
    const kept = async (id: number) => parseEarlierPlans(await s.store.getCursor(earlierPlansKey(id)));
    s.runner.scripts.plan = [plan('Add a library', 'src/lib.ts'), plan('Write it by hand', 'src/export.ts'), plan('Write it by hand', 'src/export.ts'), plan('Export as TSV', 'src/tsv.ts')];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    const first = (await s.store.get(t.id))!;
    assert.deepEqual(await kept(t.id), []);

    // The person asks for changes: the first plan is kept with their note.
    await s.pipe.revise(t.id, 'Do not add a library', { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const second = (await s.store.get(t.id))!;
    let list = await kept(t.id);
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].markdown, list[0].files, list[0].planHash, list[0].why, list[0].note], [first.plan, ['src/lib.ts'], first.planHash, 'asked', 'Do not add a library']);
    assert.equal(list[0].replacedAt, second.updatedAt);
    assert.equal(list[0].writtenAt, (await s.ledger.taskEvents('web', t.id)).filter((e) => e.type === 'task.planned').at(-1)!.ts);

    // Asked again, the planner writes the same plan: nothing was replaced.
    await s.pipe.revise(t.id, 'Keep the date format', { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.equal((await kept(t.id)).length, 1);

    // The request changes under the plan (as an edit in Linear does): the newest is first.
    await s.store.transition(t.id, ['plan_review'], 'planning', { attempts: 0 }, { type: 'task.plan_stale', payload: { reason: 'the Linear description changed after the plan was written' } });
    await s.runUntilIdle(t.id);
    list = await kept(t.id);
    assert.deepEqual(list.map((x) => [x.why, x.files[0], x.note]), [['request', 'src/export.ts', undefined], ['asked', 'src/lib.ts', 'Do not add a library']]);
    assert.equal((await s.store.get(t.id))!.planFiles[0], 'src/tsv.ts');
  });

  it('builds on the default branch as it is now, not as it was when the plan was written', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    s.setDiff([]); // nothing changed in the working copy yet
    s.setRemote({ sha: 'main222', ancestor: true });
    s.runner.during = async (role) => {
      if (role === 'build') (assert.deepEqual(s.resets, ['main222']), s.setDiff(null), s.setRemote(null));
    };
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.deepEqual(s.resets, ['main222']);
    assert.equal(await s.store.getCursor(`proof_base:${t.id}`), 'main222');
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
  });

  it('runs the specialists the policy asks for, and says who found what', async () => {
    const s = await setup({ policyExtra: 'review_lenses:\n  by_path:\n    "src/**": [security, edge-cases]\n' });
    const found = (message: string) => fence({ summary: `${message}.`, findings: [{ severity: 'P2', file: 'src/export.ts', message }] });
    s.runner.scripts.review = [found('naming'), found('no login limit'), found('empty file crashes')];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    // The change was kept for the dashboard before the pull request existed.
    assert.match(JSON.parse((await s.store.getCursor(`diff_snapshot:${t.id}`))!).patch, /export const csv/);
    assert.deepEqual(cur.findings.map((f) => [f.message, f.foundBy]), [['naming', 'General'], ['no login limit', 'Security'], ['empty file crashes', 'Edge cases']]);
    const reviews = s.runner.calls.filter((c) => c.role === 'review');
    assert.equal(reviews.length, 3);
    assert.ok(reviews.every((c) => c.readOnly));
    assert.match(reviews[1].prompt, /specialist[\s\S]*secrets[\s\S]*Already reported[\s\S]*naming/i);
    assert.match(reviews[2].prompt, /no login limit/);
    assert.match(s.prs[0].body, /\| Severity \| Where \| Finding \| Found by \|/);
    assert.match(s.prs[0].body, /no login limit \| Security \|/);
    assert.match(s.prs[0].body, /Specialist reviewers: Security, Edge cases/);
    assert.ok((await s.ledger.taskEvents('web', t.id)).some((e) => e.type === 'task.lenses'));
    const history = buildHistory(cur, await s.ledger.taskEvents('web', t.id), await s.store.runs(t.id), null);
    // One review step, with the two specialists under it instead of a step of their own.
    assert.deepEqual(history.flatMap((h) => h.reviewers ?? []).map((r) => [r.name, r.findings, r.note]), [['Security', 1, 'no login limit.'], ['Edge cases', 1, 'empty file crashes.']]);
    assert.equal(history.filter((h) => h.part === 'review' && !h.current).length, 1);
    assert.ok(!history.some((h) => h.text.startsWith('Also reviewed by')));
    assert.match((await s.store.runs(t.id)).filter((r) => r.role === 'review')[1].summary, /^Security reviewer: /);
  });

  it('runs the specialists on the model picked for them, and counts their spend apart', async () => {
    const workflow = resolveWorkflow({ preset: 'standard', overrides: { testFirst: 'off', models: { review: 'claude-opus-5-5', specialists: 'claude-haiku-5-5' } } });
    const s = await setup({ policyExtra: 'review_lenses:\n  by_path:\n    "src/**": [security]\n' });
    s.runner.name = 'claude-code';
    s.runner.scripts.review = [fence({ summary: 'ok', findings: [] }), fence({ summary: 'ok', findings: [] })];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV', workflow });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.deepEqual(s.runner.calls.filter((c) => c.role === 'review').map((c) => c.model), ['claude-opus-5-5', 'claude-haiku-5-5']);
    const spend = await s.ledger.db.query<any>("SELECT source, model FROM spend WHERE source IN ('review', 'specialists') ORDER BY id");
    assert.deepEqual(spend.map((r) => [r.source, r.model]), [['review', 'claude-opus-5-5'], ['specialists', 'claude-haiku-5-5']]);
  });

  const LENSES = 'review_lenses:\n  by_path:\n    "src/**": [security, edge-cases]\n';
  const found = (severity: string, message: string) => fence({ summary: `${message}.`, findings: [{ severity, file: 'src/export.ts', message }] });
  const standard = (overrides = {}) => resolveWorkflow({ preset: 'standard', overrides: { testFirst: 'off', ...overrides } });
  const answer = (earlier: [number, string][], findings: object[] = []) => fence({ summary: 'Checked.', findings, earlier: earlier.map(([id, status]) => ({ id, status })) });
  const approved = async (s: Awaited<ReturnType<typeof setup>>, workflow?: ResolvedWorkflow) => {
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV', ...(workflow ? { workflow } : {}) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    return (await s.store.get(t.id))!;
  };
  const reviewsAfterFix = (s: Awaited<ReturnType<typeof setup>>) => s.runner.calls.slice(s.runner.calls.findIndex((c) => c.role === 'fix')).filter((c) => c.role === 'review');

  it('after a fix only the full reviewer runs, with the earlier findings to check', async () => {
    const s = await setup({ policyExtra: LENSES });
    s.runner.scripts.review = [found('P4', 'escape commas'), found('P2', 'no login limit'), found('P2', 'empty file'), answer([[1, 'fixed'], [2, 'open'], [3, 'fixed']])];
    const t = await approved(s);
    assert.equal(t.state, 'pr_open');
    const again = reviewsAfterFix(s);
    assert.equal(again.length, 1, 'one reviewer on default settings');
    assert.match(again[0].prompt, /Findings from earlier rounds[\s\S]*E1 \[P4\][^\n]*escape commas[\s\S]*E2 [^\n]*no login limit[\s\S]*E3 /);
    assert.deepEqual(t.findings.map((f) => [f.message, f.foundBy]), [['no login limit', 'Security']], 'what was not fixed stays, with who raised it');
    const log: FindingLog = JSON.parse((await s.store.getCursor(findingLogKey(t.id)))!);
    assert.deepEqual(log.items.map((i) => [i.id, i.raised, i.status, i.closed ?? null]), [[1, 1, 'fixed', 2], [2, 1, 'open', null], [3, 1, 'fixed', 2]]);
    assert.deepEqual(log.rounds.map((r) => [r.n, r.reviewed]), [[1, true], [2, true]]);
  });

  it('runs the specialists every round when the workflow says so', async () => {
    const s = await setup({ policyExtra: LENSES });
    s.runner.scripts.review = [found('P4', 'escape commas'), CLEAN, CLEAN, answer([[1, 'fixed']]), CLEAN, CLEAN];
    const t = await approved(s, standard({ specialistsEveryRound: true }));
    assert.equal(t.state, 'pr_open');
    assert.equal(reviewsAfterFix(s).length, 3);
  });

  it('a blocking finding the reviewer does not call fixed still blocks, whatever the fix agent did', async () => {
    const s = await setup();
    s.runner.scripts.review = [BLOCKING, answer([]), answer([])];
    const t = await approved(s, standard({ fixRounds: 1 }));
    assert.equal(t.state, 'stuck');
    assert.deepEqual(t.findings.map((f) => f.message), ['escape commas']);
  });

  it('runs the specialists the task\'s workflow adds, beside the policy\'s', async () => {
    const s = await setup({ policyExtra: 'review_lenses:\n  by_path:\n    "src/**": [security]\n' });
    s.runner.scripts.review = [CLEAN, CLEAN, CLEAN];
    const workflow = resolveWorkflow({ preset: 'standard', overrides: { specialists: { high: ['a11y'], custom: { a11y: 'keyboard use' } } } });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const reviews = s.runner.calls.filter((c) => c.role === 'review');
    assert.equal(reviews.length, 3);
    assert.match(reviews[2].prompt, /keyboard use/);
    assert.match(s.prs[0].body, /Specialist reviewers: a11y, Security|Specialist reviewers: Security, a11y/);
  });

  it('a specialist can block the change, and a specialist that fails is not skipped', async () => {
    const s = await setup({ policyExtra: 'review_lenses:\n  by_path:\n    "src/**": [security]\n' });
    s.runner.scripts.review = [CLEAN, 'no json here', CLEAN, BLOCKING, CLEAN, CLEAN];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.equal(s.prs.length, 0, 'no PR opens without the specialist');
    await s.runUntilIdle(t.id);
    assert.deepEqual(s.runner.calls.map((c) => c.role), ['plan', 'build', 'review', 'review', 'review', 'review', 'fix', 'review'], 'the specialist is not run again after the fix');
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
  });

  it('records what a watchable agent does, and why it failed, in the run log', async () => {
    const s = await setup();
    s.runner.name = 'claude-code';
    s.runner.scripts.plan = [{ ok: false, exitCode: 1, output: 'Not logged in', usage: null, timedOut: false, raw: '' }];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.runUntilIdle(t.id);
    const [run] = await s.store.runs(t.id);
    const file = path.join(s.home, 'workspaces', 'web', 'tasks', String(t.id), 'runs', `${run.id}.events.jsonl`);
    const events = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(events.map((e) => e.type), ['prompt', 'error']);
    assert.match(events[1].text, /Not logged in/);
  });

  it('names you by your GitHub login in the PR when Masna knows it', async () => {
    const s = await setup({ you: 'octo-dev' });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Export history as CSV' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.match(s.prs[0].body, /Plan approved by octo-dev \(dashboard\)/);
  });

  it('fixes blocking findings, at most twice, then opens a draft PR and asks for a person', async () => {
    const s = await setup();
    s.runner.scripts.review = [BLOCKING, BLOCKING, BLOCKING];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const cur = await s.store.get(t.id);
    assert.equal(cur!.state, 'stuck');
    assert.equal(cur!.fixRounds, 2);
    assert.match(cur!.stuckReason!, /blocking/);
    assert.equal(s.runner.calls.filter((c) => c.role === 'fix').length, 2);
    assert.equal(s.prs[0].draft, true);
    assert.match(s.prs[0].body, /escape commas/);
    assert.match(s.prs[0].body, /^> ⛔ \*\*Draft: needs you before it can merge\.\*\* 1 blocking finding still open after 2 fix rounds\./);
    assert.match(s.prs[0].body, /## Blocking: fix these before merging\n\n- ⛔ \*\*escape commas\*\* P4\. \(\[export\.ts\]\(https:\/\/github\.com\/acme\/web\/blob\/abc123\/src\/export\.ts\)\)/);

    s.runner.scripts.review = [CLEAN];
    await s.pipe.retry(t.id);
    const again = await s.store.get(t.id);
    assert.deepEqual([again!.state, again!.fixGrant], ['fixing', 4]);
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    assert.equal(s.prs.length, 1, 'the same PR is reused');
    assert.deepEqual(s.drafts.at(-1), [41, false], 'a clean review takes the reused PR out of draft');
  });

  it('treats failing tests as a blocking finding', async () => {
    const s = await setup({ testsPass: [false, true] });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    const fix = s.runner.calls.find((c) => c.role === 'fix');
    assert.match(fix!.prompt, /Tests failed/);
  });

  it('retries an unparsable plan once, then gets stuck', async () => {
    const s = await setup();
    s.runner.scripts.plan = ['I could not do it.', 'Still nothing.'];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.pipe.advance(t.id); // new -> planning
    await s.pipe.advance(t.id); // plan attempt 1 fails
    assert.equal((await s.store.get(t.id))!.state, 'planning');
    assert.equal(s.queued.at(-1)!.delay > 0, true);
    await s.pipe.advance(t.id); // attempt 2 fails
    const cur = await s.store.get(t.id);
    assert.equal(cur!.state, 'stuck');
    assert.match(cur!.stuckReason!, /plan JSON/);
  });

  it('never runs an agent without Docker', async () => {
    const s = await setup({ dockerUp: false });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.runUntilIdle(t.id);
    const cur = await s.store.get(t.id);
    assert.equal(cur!.state, 'stuck');
    assert.match(cur!.stuckReason!, /Docker is not available/);
    assert.equal(s.runner.calls.length, 0);
  });

  it('gets stuck when the build changes nothing', async () => {
    const s = await setup({ noChanges: true });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    const cur = await s.store.get(t.id);
    assert.equal(cur!.state, 'stuck');
    assert.match(cur!.stuckReason!, /no changes/);
    assert.equal(s.pushes.length, 0);
  });

  it('builds one task per project at a time', async () => {
    const s = await setup();
    const a = await s.store.create({ project: 'web', source: 'dashboard', title: 'a', body: '' });
    const b = await s.store.create({ project: 'web', source: 'dashboard', title: 'b', body: '' });
    for (const t of [a, b]) {
      await s.runUntilIdle(t.id);
      await s.pipe.approve(t.id, { email: 'd@x' });
    }
    await s.pipe.advance(a.id); // approved -> building
    await s.pipe.advance(b.id); // waits: a holds the slot
    assert.equal((await s.store.get(b.id))!.state, 'approved');
    assert.ok(s.queued.at(-1)!.delay > 0);
  });

  async function planned(s: Awaited<ReturnType<typeof setup>>, files: string[][]) {
    const out = [];
    for (const [i, planFiles] of files.entries()) {
      const t = await s.store.create({ project: 'web', source: 'dashboard', title: `t${i}`, body: '' });
      await s.runUntilIdle(t.id);
      await s.pipe.approve(t.id, { email: 'd@x' });
      await s.store.update(t.id, { planFiles }, { type: 't' });
      out.push(t);
    }
    return out;
  }
  const statesOf = async (s: Awaited<ReturnType<typeof setup>>, ts: { id: number }[]) => Promise.all(ts.map(async (t) => (await s.store.get(t.id))!.state));

  it('builds as many tasks at once as the project allows', async () => {
    const s = await setup({ tasksAtOnce: 2 });
    const ts = await planned(s, [['src/a.ts'], ['src/b.ts'], ['src/c.ts']]);
    await Promise.all(ts.map((t) => s.pipe.advance(t.id))); // all asked at the same moment
    assert.deepEqual(await statesOf(s, ts), ['building', 'building', 'approved']);
    assert.deepEqual(await waitFor(s.store, s.project, (await s.store.get(ts[2].id))!), { why: 'full', tasks: [1, 2], files: [] });
  });

  it('holds a task that changes the same file as a building one', async () => {
    const s = await setup({ tasksAtOnce: 3 });
    const ts = await planned(s, [['src/a.ts'], ['./src/a.ts', 'src/b.ts'], ['src/c.ts']]);
    for (const t of ts) await s.pipe.advance(t.id);
    assert.deepEqual(await statesOf(s, ts), ['building', 'approved', 'building']);
    assert.deepEqual(await waitFor(s.store, s.project, (await s.store.get(ts[1].id))!), { why: 'files', tasks: [1], files: ['src/a.ts'] });
  });

  it('keeps holding the same files until the pull request is merged or closed', async () => {
    const s = await setup({ tasksAtOnce: 2 });
    const ts = await planned(s, [['src/a.ts'], ['src/a.ts']]);
    await s.pipe.advance(ts[0].id);
    const waiting = async () => waitFor(s.store, s.project, (await s.store.get(ts[1].id))!);
    const held = { why: 'files', tasks: [1], files: ['src/a.ts'] };
    await s.store.transition(ts[0].id, ['building'], 'pr_open', { prNumber: 7 }, { type: 't' });
    assert.deepEqual(await waiting(), held);
    await s.store.transition(ts[0].id, ['pr_open'], 'stuck', { resumeState: 'fixing' }, { type: 't' });
    assert.deepEqual(await waiting(), held);
    await setHold(s.store, ts[0].id, { reason: 'paused', at: 'now' });
    assert.deepEqual(await waiting(), held);
    await s.store.transition(ts[0].id, ['stuck'], 'done', {}, { type: 't' });
    assert.equal(await waiting(), null);
    await s.pipe.advance(ts[1].id);
    assert.equal((await s.store.get(ts[1].id))!.state, 'building');
  });

  it('counts files a building task changed beyond its plan', async () => {
    const s = await setup({ tasksAtOnce: 2 });
    const ts = await planned(s, [['src/a.ts'], ['src/b.ts']]);
    await s.pipe.advance(ts[0].id);
    await s.store.setCursor(diffSnapshotKey(ts[0].id), JSON.stringify(snapshotOf('diff --git a/src/b.ts b/src/b.ts\n', null, 'now')));
    await s.pipe.advance(ts[1].id);
    assert.deepEqual(await statesOf(s, ts), ['building', 'approved']);
  });

  it('runs a step once even when two workers advance the same task', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.pipe.advance(t.id);
    await Promise.all([s.pipe.advance(t.id), s.pipe.advance(t.id)]);
    assert.equal(s.runner.calls.filter((c) => c.role === 'plan').length, 1);
  });

  it('closes the task when its PR merges, and cancels it when the PR is closed', async () => {
    const s = await setup();
    const a = await s.store.create({ project: 'web', source: 'dashboard', title: 'a', body: '' });
    await s.store.transition(a.id, ['new'], 'pr_open', { prNumber: 41 }, { type: 't' });
    const b = await s.store.create({ project: 'web', source: 'dashboard', title: 'b', body: '' });
    await s.store.transition(b.id, ['new'], 'pr_open', { prNumber: 42 }, { type: 't' });
    const o = (pr: number, state: Outcome['state']): Outcome => ({
      project: 'web', prNumber: pr, state, approvals: 0, changesRequested: 0, reverted: false, syncedAt: '',
    } as Outcome);
    await s.pipe.reconcile('web', new Map([['web#41', o(41, 'merged')], ['web#42', o(42, 'closed')]]));
    assert.equal((await s.store.get(a.id))!.state, 'done');
    assert.equal((await s.store.get(b.id))!.state, 'cancelled');
  });

  it('creates the Linear issue for a dashboard task and posts the plan there', async () => {
    const s = await setup({ linear: true });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Linked', body: 'b' });
    await s.runUntilIdle(t.id);
    const cur = await s.store.get(t.id);
    assert.ok(cur!.linearId);
    const issue = s.api.issues.get(cur!.linearId!)!;
    assert.equal(issue.state, 'Plan review');
    assert.ok(s.api.factoryComments(issue.id).some((c) => /Plan for approval/.test(c.body)));
  });
});

describe('models per step', () => {
  it('runs each step on the model its task\'s workflow picks for that agent, and records it', async () => {
    const s = await setup();
    s.runner.name = 'claude-code';
    const workflow = resolveWorkflow({ preset: 'standard', overrides: { models: { default: 'claude-sonnet-5-5', plan: 'claude-opus-5-5', build: 'gpt-5-codex' } } });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV', workflow });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.deepEqual(
      s.runner.calls.map((c) => [c.role, c.model]),
      [['plan', 'claude-opus-5-5'], ['build', 'gpt-5-codex'], ['review', 'claude-sonnet-5-5']],
    );
    assert.deepEqual((await s.store.runs(t.id)).filter((r) => r.role !== 'install' && r.role !== 'test').map((r) => r.usage?.model), ['claude-opus-5-5', 'gpt-5-codex', 'claude-sonnet-5-5']);
    const spend = await s.ledger.db.query<any>('SELECT source, model FROM spend ORDER BY id');
    assert.deepEqual(spend.map((r) => [r.source, r.model]), [['plan', 'claude-opus-5-5'], ['build', 'gpt-5-codex'], ['review', 'claude-sonnet-5-5']]);
  });

  it('leaves the agent on its own default when the workflow names no model', async () => {
    const s = await setup();
    s.runner.name = 'claude-code';
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    assert.equal(s.runner.calls[0].model, null);
    assert.equal((await s.store.runs(t.id))[0].usage?.model, undefined);
  });
});

describe('approving at the wrong time', () => {
  it('says the task is not waiting for approval, without reading the policy', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    const r = await s.pipe.approve(t.id, { email: 'd@x' });
    assert.deepEqual(r.ok ? 'ok' : r.reason, 'the task is new, not waiting for approval');
  });
});

describe('when the policy cannot be read', () => {
  it('never reports that anyone may approve, and refuses the approval with the reason', async () => {
    const s = await setup({ policyError: 'GitHub 404 for /repos/acme/web' });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.store.transition(t.id, ['new'], 'plan_review', { plan: 'p', planFiles: ['src/billing/a.ts'] }, { type: 't' });
    const r = await s.pipe.approve(t.id, { email: 'd@x' });
    assert.equal(r.ok, false);
    assert.match(r.ok ? '' : r.reason, /could not read the policy: GitHub 404/);
    assert.equal((await s.store.get(t.id))!.state, 'plan_review');
  });
});

describe('review fixes', () => {
  const toPlanReview = async (s: Awaited<ReturnType<typeof setup>>) => {
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    return t;
  };

  it('opens no PR when the task is cancelled while the reviewer runs', async () => {
    const s = await setup();
    const t = await toPlanReview(s);
    await s.pipe.approve(t.id, { email: 'd@x' });
    s.runner.during = async (role) => {
      if (role === 'review') await s.pipe.cancel(t.id, 'me');
    };
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'cancelled');
    assert.equal(s.prs.length, 0);
    assert.equal(s.pushes.length, 0);
  });

  it('builds on commits a person pushed to the draft PR instead of overwriting them', async () => {
    const s = await setup();
    s.runner.scripts.review = [BLOCKING, BLOCKING, BLOCKING, CLEAN];
    const t = await toPlanReview(s);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'stuck');
    assert.deepEqual(s.pushExpect, [null], 'first push requires the branch not to exist');
    s.setRemote({ sha: 'human1', ancestor: false }); // a person fixes it by hand
    await s.pipe.retry(t.id);
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    assert.deepEqual(s.resets, ['human1']);
    assert.equal(s.pushExpect.at(-1), 'human1', 'the push is leased on the commit it built on');
  });

  it('a PR Masna just merged closes its task without waiting for the next poll', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'a', body: '' });
    await s.store.transition(t.id, ['new'], 'pr_open', { prNumber: 41 }, { type: 't' });
    await s.pipe.merged('web', 41);
    assert.equal((await s.store.get(t.id))!.state, 'done');
  });

  it('cancels the task when its PR is closed without merging, even with no outcome recorded', async () => {
    const s = await setup({ prState: 'closed' });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'a', body: '' });
    await s.store.transition(t.id, ['new'], 'pr_open', { prNumber: 41 }, { type: 't' });
    await s.pipe.reconcile('web', new Map());
    assert.equal((await s.store.get(t.id))!.state, 'cancelled');
  });

  it('binds an approval to the plan the approver saw', async () => {
    const s = await setup();
    const t = await toPlanReview(s);
    const cur = (await s.store.get(t.id))!;
    const stale = await s.pipe.approve(t.id, { email: 'd@x' }, 'an-older-plan-hash');
    assert.equal(stale.ok, false);
    assert.match(stale.ok ? '' : stale.reason, /plan changed/);
    assert.equal((await s.pipe.approve(t.id, { email: 'd@x' }, cur.planHash!)).ok, true);
  });

  it('flags guarded files the approved plan did not list, in the PR and in Linear', async () => {
    const s = await setup({ diffFiles: ['src/export.ts', 'src/billing/charge.ts'], linear: true });
    const t = await toPlanReview(s);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    assert.match(s.prs[0].body, /src\/billing\/charge\.ts[\s\S]*sara/);
    const issue = (await s.store.get(t.id))!.linearId!;
    assert.ok(s.api.factoryComments(issue).some((c) => /did not list/.test(c.body) && /src\/billing\/charge\.ts/.test(c.body)));
  });

  it('flags every file outside the approved plan on the PR, but not a lock file next to a planned manifest', async () => {
    const s = await setup({ diffFiles: ['src/export.ts', 'docs/user-guide.md', 'package-lock.json'], linear: true });
    const t = await toPlanReview(s);
    await s.store.update(t.id, { planFiles: ['src/export.ts', 'package.json'] });
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    const drift = cur.findings.filter((f) => /did not list/.test(f.message));
    assert.deepEqual(drift.map((f) => f.message), ['The change touches files the approved plan did not list: docs/user-guide.md. Check they belong in this change.']);
    assert.equal(drift[0].severity, 'minor');
    assert.match(s.prs[0].body, /did not list: docs\/user-guide\.md/);
    const issue = cur.linearId!;
    assert.ok(!s.api.factoryComments(issue).some((c) => /did not list/.test(c.body)), 'unguarded files are not said on Linear');
  });

  it('refuses to push while the default branch is unprotected', async () => {
    const s = await setup({ unprotected: true });
    const t = await toPlanReview(s);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'stuck');
    assert.match(cur.stuckReason!, /not protected.*Push to an unprotected branch/);
    assert.equal(s.pushes.length, 0);
  });

  it('pushes and opens the PR while the testing allowance is on, and records that it did', async () => {
    const s = await setup({ unprotected: true, allowUnprotected: true });
    const t = await toPlanReview(s);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open', cur.stuckReason ?? '');
    assert.equal(s.pushes.length, 1);
    const ev = (await s.ledger.events({ project: 'web' })).find((e) => e.type === 'task.unprotected_push');
    assert.ok(ev, 'the push to an unprotected repo is on the ledger');
  });
});

describe('task pipeline: proof of work', () => {
  const STEPS_PLAN = `### What will change\nCSV.\n## Steps\n1. Add CSV export\n2. Escape notes\n\n${fence({ files: ['src/export.ts'], steps: ['Add CSV export', 'Escape notes'], pages: ['/history'] })}`;
  const review = (checklist: unknown[], findings: unknown[] = []) => fence({ summary: 'ok', findings, checklist });
  const done = (step: number) => ({ step, status: 'done', where: [{ file: 'src/export.ts', lines: [1, 1] }], tests: [] });
  async function toPr(s: Awaited<ReturnType<typeof setup>>, title = 'Add CSV export') {
    const t = await s.store.create({ project: 'web', source: 'dashboard', title, body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    return t.id;
  }

  it('PR body carries proof pinned to the commit', async () => {
    const s = await setup();
    s.runner.scripts.plan = [STEPS_PLAN];
    s.runner.scripts.review = [review([done(1), done(2)])];
    await toPr(s);
    assert.match(s.prs[0].body, /<summary><b>Proof of work<\/b> · commit abc123 · tests, plan checklist<\/summary>/);
    assert.match(s.prs[0].body, /\*\*Tests\*\* ✅ [^\n]*on `abc123`/, 'one proof line at the top');
    assert.match(s.prs[0].body, /\| ✅ \| 1\. Add CSV export/);
    assert.match(s.prs[0].body, /npm test/);
  });

  it('receipt is not pinned when the commit differs from the tested tree', async () => {
    const s = await setup({ treeOf: 'other-tree' });
    await toPr(s);
    assert.match(s.prs[0].body, /The tests did not run on this commit\./);
    assert.doesNotMatch(s.prs[0].body, /for commit abc123/);
  });

  it('lists files the test run changed', async () => {
    const s = await setup({ changedByTests: ['src/__snapshots__/x.snap'] });
    await toPr(s);
    assert.match(s.prs[0].body, /The test run changed these files[^\n]*x\.snap/);
  });

  it('a not-done step blocks and goes to a fix round', async () => {
    const s = await setup();
    s.runner.scripts.plan = [STEPS_PLAN];
    s.runner.scripts.review = [review([done(1), { step: 2, status: 'not_done', where: [], tests: [] }]), review([done(1), done(2)])];
    await toPr(s);
    assert.equal(s.runner.calls.filter((c) => c.role === 'fix').length, 1);
    assert.match(s.runner.calls.find((c) => c.role === 'fix')!.prompt, /Plan step 2 not done: Escape notes/);
    assert.equal(s.prs[0].draft, false);
  });

  it('a changed step with a reason does not block', async () => {
    const s = await setup();
    s.runner.scripts.plan = [STEPS_PLAN];
    s.runner.scripts.build = [`done\n${fence({ deviations: [{ step: 2, reason: 'notes are already escaped' }] })}`];
    s.runner.scripts.review = [review([done(1), { step: 2, status: 'changed', where: [], tests: [] }])];
    await toPr(s);
    assert.equal(s.runner.calls.filter((c) => c.role === 'fix').length, 0);
    assert.match(s.prs[0].body, /Changed from the approved plan[\s\S]*Step 2: notes are already escaped/);
  });

  it('missing checklist still opens the PR', async () => {
    const s = await setup();
    s.runner.scripts.plan = [STEPS_PLAN];
    await toPr(s);
    assert.equal(s.prs.length, 1);
    assert.match(s.prs[0].body, /Checklist missing/);
  });

  it('old task without steps', async () => {
    const s = await setup();
    s.runner.scripts.plan = [`### What will change\nx\n## Steps\n1. a\n\n${fence({ files: ['src/export.ts'], steps: ['a'] })}`];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'old', body: '' });
    await s.runUntilIdle(t.id);
    await s.ledger.db.query('DELETE FROM task_extras WHERE task_id = $1', [t.id]); // planned before proof of work
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    assert.match(s.prs[0].body, /This task's plan has no step list/);
  });

  it('UI changes get before/after screenshots on the masna/proof branch', async () => {
    const s = await setup({ screenshots: true, diffFiles: ['src/app/history.tsx'] });
    s.runner.scripts.plan = [STEPS_PLAN];
    const id = await toPr(s);
    assert.equal(s.publishes.length, 1);
    assert.deepEqual(Object.keys(s.publishes[0].add).sort(), [`${id}/abc123/history-1280-after.png`, `${id}/abc123/history-1280-before.png`, `${id}/abc123/history-390-after.png`, `${id}/abc123/history-390-before.png`]);
    assert.match(s.prs[0].body, /blob\/masna\/proof\/\d+\/abc123\/history-390-after\.png\?raw=true/);
    assert.ok(fs.existsSync(path.join(s.home, 'proof', String(id), 'history-390-after.png')), 'kept for the dashboard');
  });

  it('a new visual problem goes back to the fix agent, and the reviewer gets the screens', async () => {
    const s = await setup({ screenshots: true, diffFiles: ['src/app/history.tsx'], cutOff: [true, false] });
    s.runner.scripts.plan = [STEPS_PLAN];
    s.runner.scripts.build = [`Done.\n${fence({ deviations: [], views: [{ path: '/history', steps: [{ click: 'Edit' }] }] })}`];
    const id = await toPr(s);
    const roles = s.runner.calls.map((c) => c.role);
    assert.deepEqual(roles, ['plan', 'build', 'review', 'fix', 'review']);
    assert.match(s.runner.calls[1].prompt, /## Visual check/);
    const review = s.runner.calls[2];
    assert.match(review.prompt, /\/masna\/screens\/after\/history-390\.png: after, \/history → Edit, 390px wide/);
    assert.ok(review.images!.files.includes('after/history-390.png'));
    const fix = s.runner.calls[3];
    assert.match(fix.prompt, /Visual check: on \/history → Edit, button "Cancel" is cut off by the window/);
    assert.match(fix.prompt, /These are the screens it opens now:[\s\S]*"click":"Edit"/);
    assert.equal((await s.store.get(id))!.state, 'pr_open');
    assert.match(s.prs[0].body, /### Visual check[\s\S]*✅ Nothing new is cut off or sticks out on 1 screen,/);
    const runs = (await s.store.runs(id)).filter((r) => r.role === 'visual').sort((a, b) => a.id - b.id);
    assert.deepEqual(runs.map((r) => r.ok), [false, true]);
  });

  it('screenshot failure still opens the PR on time', async () => {
    const s = await setup({ screenshots: true, shotsTimeout: true, diffFiles: ['src/app/history.tsx'] });
    await toPr(s);
    assert.equal(s.prs.length, 1);
    assert.match(s.prs[0].body, /The visual check did not run: timed out/);
    assert.equal(s.publishes.length, 0);
  });

  it('no screenshots when the change does not touch the UI', async () => {
    const s = await setup({ screenshots: true });
    await toPr(s);
    assert.ok(!s.sandboxCalls.some((c) => c.join(' ').includes('capture.mjs')));
    assert.doesNotMatch(s.prs[0].body, /### (Screenshots|Visual check)/);
  });

  for (const [prState, end] of [['merged', 'done'], ['closed', 'cancelled']] as const) {
    it(`a ${prState} PR keeps its images, which its description still shows`, async () => {
      const s = await setup({ screenshots: true, diffFiles: ['src/app/history.tsx'], prState });
      s.runner.scripts.plan = [STEPS_PLAN];
      const id = await toPr(s);
      await s.pipe.reconcile('web', new Map());
      assert.equal((await s.store.get(id))!.state, end);
      assert.ok(!s.publishes.some((x) => !x.squash && !Object.keys(x.add).length), 'nothing was removed from masna/proof');
      assert.ok(fs.existsSync(path.join(s.home, 'proof', String(id), 'history-390-after.png')), 'the dashboard keeps its copy');
    });
  }

  it('compacts the proof branch at most once a week', async () => {
    const s = await setup();
    const now = Date.parse('2026-12-11T00:00:00Z');
    await s.pipe.compactProof(now);
    await s.pipe.compactProof(now + 24 * 3600_000);
    assert.equal(s.publishes.filter((x) => x.squash).length, 1);
    await s.pipe.compactProof(now + 8 * 24 * 3600_000);
    assert.equal(s.publishes.filter((x) => x.squash).length, 2);
  });

  it('the proof diff is taken against the commit the plan started from', async () => {
    const s = await setup();
    s.runner.scripts.plan = [STEPS_PLAN];
    await toPr(s);
    assert.ok(s.diffBases.includes('base000'), `diff bases: ${s.diffBases.join(',')}`);
  });

  it('a publish that loses the race to another task is retried', async () => {
    const s = await setup({ screenshots: true, diffFiles: ['src/app/history.tsx'], publishFailures: 1 });
    s.runner.scripts.plan = [STEPS_PLAN];
    await toPr(s);
    assert.equal(s.publishes.length, 1);
    assert.doesNotMatch(s.prs[0].body, /could not publish/);
  });

  it('cancelling a task from the dashboard keeps the images once it has a PR', async () => {
    const s = await setup();
    const id = await toPr(s);
    const before = s.publishes.length;
    await s.pipe.cancel(id);
    assert.equal(s.publishes.length, before);
  });

  it('cancelling a task without a PR removes its images', async () => {
    const s = await setup();
    const id = await toPr(s);
    await s.store.db.query('UPDATE tasks SET pr_number = NULL WHERE id = $1', [id]);
    await s.pipe.cancel(id);
    assert.deepEqual(s.publishes.at(-1), { add: {}, remove: [`${id}/`], squash: false });
  });
});

describe('task pipeline under a workflow', () => {
  // Careful writes tests first; these tests are about its other steps (test-first has its own file).
  const wf = (preset: 'standard' | 'careful' | 'fast', overrides = {}) => resolveWorkflow({ preset, overrides: { testFirst: 'off', ...overrides } });
  const PLAN_BILLING = `### What will change\nFix rounding.\n## Steps\n1. Fix it\n\n${fence({ files: ['src/billing/total.ts'], steps: ['Fix it'] })}`;

  it('a task keeps the workflow it was created with, and the ledger names it', async () => {
    const s = await setup();
    const careful = wf('careful', { fixRounds: 4 });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: careful });
    assert.equal(t.fixGrant, 4, 'fix rounds come from the workflow');
    assert.deepEqual(await s.store.workflow(t.id), { preset: 'careful', settings: careful.settings, hash: careful.hash });
    const created = (await s.ledger.events({ project: 'web', limit: 5 })).find((e) => e.type === 'task.created')!;
    assert.equal((created.payload as any).workflow_hash, careful.hash);
    const plain = await s.store.create({ project: 'web', source: 'dashboard', title: 'y', body: '' });
    assert.equal(plain.fixGrant, 2);
    assert.equal((await s.store.workflow(plain.id)).hash, resolveWorkflow(undefined).hash, 'no workflow given means Standard');
  });

  it('starts a low-risk plan without waiting when the workflow allows it', async () => {
    const s = await setup({ lowRisk: true });
    const fast = wf('fast');
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '', workflow: fast });
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    assert.deepEqual([cur.approvedBy, cur.approvedVia], ['the factory', 'workflow']);
    assert.match(s.prs[0].body, /without waiting for approval/);
    const ev = (await s.ledger.events({ project: 'web', limit: 50 })).find((e) => e.type === 'task.approved')!;
    assert.deepEqual([(ev.payload as any).via, (ev.payload as any).workflow_hash], ['workflow', fast.hash]);
  });

  it("waits for a person on a low-risk plan for text someone else wrote", async () => {
    const s = await setup({ lowRisk: true });
    const t = await s.store.create({ project: 'web', source: 'github', title: 'x', body: '', linearId: 'PVTI_1', workflow: wf('fast') });
    await s.store.setCursor(needsPersonKey(t.id), 'the issue was written by someone else');
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'plan_review');
  });

  it("runs a reviewer's test on a copy, tells the reviewer, and keeps what it confirms", async () => {
    const s = await setup();
    const found = fence({ summary: 'One.', findings: [{ severity: 'P3', file: 'src/a.ts', message: 'cancelled events accept invites', probe: { files: [{ path: 'test/probe.test.ts', content: 'x' }] } }] });
    const verdict = fence({ verdicts: [{ finding: 1, verdict: 'confirm', severity: 'P4' }] });
    s.runner.scripts.review = [found, verdict, CLEAN, CLEAN];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { fixRounds: 1 }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const asked = s.runner.calls.filter((c) => c.role === 'review').map((c) => c.prompt);
    assert.match(asked[1], /What ran: new file test\/probe\.test\.ts/);
    assert.ok(s.runner.calls.some((c) => c.role === 'fix'), 'raised to P4, it went back to be fixed');
    const events = await s.ledger.events({ project: 'web', limit: 100 });
    assert.deepEqual((events.find((e) => e.type === 'task.probed')!.payload as any).confirmed, 1);
    assert.ok(!(await s.store.get(t.id))!.findings.some((f) => 'probe' in f));
  });

  it("offers reviewers no tests when the workflow's review tests is 0", async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { reviewTests: 0 }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const asked = s.runner.calls.filter((c) => c.role === 'review').map((c) => c.prompt);
    assert.ok(asked.length && asked.every((p) => !p.includes('"probe"')));
  });

  it('waits for a person when a low-risk plan still has open questions', async () => {
    const s = await setup({ lowRisk: true });
    s.runner.scripts.plan = [`### What will change\nx\n### Open questions\n- Lock cancelled events? This plan does not.\n## Steps\n1. Do it\n\n${fence({ files: ['src/a.ts'], steps: ['Do it'] })}`];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('fast') });
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'plan_review');
  });

  it('still waits for a person when the plan is not low risk or has named approvers', async () => {
    const high = await setup();
    const t1 = await high.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('fast') });
    await high.runUntilIdle(t1.id);
    assert.equal((await high.store.get(t1.id))!.state, 'plan_review', 'files with no rule are high risk');

    const owned = await setup({ lowRisk: true });
    owned.runner.scripts.plan = [PLAN_BILLING];
    const t2 = await owned.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('fast') });
    await owned.runUntilIdle(t2.id);
    assert.equal((await owned.store.get(t2.id))!.state, 'plan_review', 'billing has a named approver');

    const std = await setup({ lowRisk: true });
    const t3 = await std.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard') });
    await std.runUntilIdle(t3.id);
    assert.equal((await std.store.get(t3.id))!.state, 'plan_review', 'Standard always waits');
  });

  it('stops after the workflow\'s fix rounds, and Retry grants that many again', async () => {
    const s = await setup();
    s.runner.scripts.review = [BLOCKING, BLOCKING, BLOCKING];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { fixRounds: 1 }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.deepEqual([cur.state, cur.fixRounds], ['stuck', 1]);
    assert.match(cur.stuckReason!, /after 1 fix round;.*Retry for 1 more round\./);
    await s.pipe.retry(t.id);
    assert.equal((await s.store.get(t.id))!.fixGrant, 2);
  });

  it('with no fix rounds, a blocking review waits for a person at once, and Retry still grants one', async () => {
    const s = await setup();
    s.runner.scripts.review = [BLOCKING];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { fixRounds: 0 }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'stuck');
    assert.equal(s.runner.calls.filter((c) => c.role === 'fix').length, 0);
    await s.pipe.retry(t.id);
    assert.equal((await s.store.get(t.id))!.fixGrant, 1);
  });

  it('runs the repo\'s CI locally before the PR, sends a failing job back to be fixed, and the PR says it passed', async () => {
    const failed = { jobs: [{ id: 'check', name: 'check', workflow: 'ci.yml', ok: false, seconds: 9, step: 'npm ci', error: 'npm error Missing: date-fns@4.4.0 from lock file', log: 'npm ci\nnpm error Missing: date-fns@4.4.0 from lock file' }] };
    const passed = { jobs: [{ id: 'check', name: 'check', workflow: 'ci.yml', ok: true, seconds: 12 }, { id: 'mac', name: 'mac', workflow: 'ci.yml', ok: null, skipped: 'it runs on macos-latest, and only Linux jobs run locally' }] };
    const s = await setup({ localCi: [failed, passed] });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { localCi: true }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    assert.equal(s.localCiRuns.length, 2, 'once before the fix, once after');
    assert.ok(s.localCiRuns[0].base, 'the workflow files come from the commit the task started from');
    assert.deepEqual(s.localCiRuns[0].checks, [], 'no CI checks listed: every pull_request job');
    assert.equal(s.runner.calls.filter((c) => c.role === 'review').length, 1, 'no agent reviews a change that fails its CI: only the run after the fix');
    const fix = s.runner.calls.find((c) => c.role === 'fix')!;
    assert.match(fix.prompt, /Local CI: the repository's CI job `check` \(ci.yml\) failed at step "npm ci": npm error Missing/);
    assert.match(fix.prompt, /from lock file/, 'the log goes to the fix agent');
    assert.match(s.prs.at(-1)!.body, /Local CI \(act\): `check` passed in 12s, `mac` skipped \(it runs on macos-latest/);
    const ev = (await s.ledger.events({ project: 'web', limit: 50 })).filter((e) => e.type === 'task.local_ci');
    assert.equal(ev.length, 2);
  });

  it('opens the PR anyway when Docker is not running, and says local CI did not run', async () => {
    const s = await setup({ localCi: 'missing' });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { localCi: true }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    assert.equal(s.localCiRuns.length, 0);
    assert.match(s.prs.at(-1)!.body, /Local CI: not run \(Docker is not running/);
  });

  it('runs no local CI when the workflow leaves it off', async () => {
    const s = await setup({ localCi: [{ jobs: [] }] });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard') });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.equal(s.localCiRuns.length, 0);
    assert.doesNotMatch(s.prs.at(-1)!.body, /Local CI/);
  });

  it('takes no screenshots when the workflow turns them off', async () => {
    const s = await setup({ screenshots: true, diffFiles: ['src/app/history.tsx'] });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('fast', { planApproval: 'always' }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'dev@example.com' });
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    assert.equal(s.publishes.length, 0);
    assert.ok(!s.sandboxCalls.some((c) => c.join(' ').includes('npm run dev')));
  });

  const P4 = fence({ summary: 'One bug.', findings: [{ severity: 'P4', file: 'src/export.ts', lines: [1, 1], evidence: 'csv = 1', confidence: 'high', message: 'escape commas' }] });
  const P3 = fence({ summary: 'Edge case.', findings: [{ severity: 'P3', file: 'src/export.ts', message: 'empty export' }] });

  it('the workflow decides which severities block', async () => {
    const fast = await setup();
    fast.runner.scripts.review = [P4];
    const t1 = await fast.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { blockAt: 5 }) });
    await fast.runUntilIdle(t1.id);
    await fast.pipe.approve(t1.id, { email: 'd@x' });
    await fast.runUntilIdle(t1.id);
    const done = (await fast.store.get(t1.id))!;
    assert.equal(done.state, 'pr_open', 'a P4 does not block when only P5 does');
    assert.deepEqual([done.findings[0].priority, done.findings[0].severity], [4, 'minor']);
    assert.match(fast.prs[0].body, /\| P4 \| src\/export\.ts:1-1 \| escape commas \|/);

    const strict = await setup();
    strict.runner.scripts.review = [P3, CLEAN];
    const t2 = await strict.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { blockAt: 3 }) });
    await strict.runUntilIdle(t2.id);
    await strict.pipe.approve(t2.id, { email: 'd@x' });
    await strict.runUntilIdle(t2.id);
    assert.equal(strict.runner.calls.filter((c) => c.role === 'fix').length, 1, 'a P3 blocks when P3 and up block');
    assert.match(strict.runner.calls.find((c) => c.role === 'fix')!.prompt, /\[P3 blocking\]/);
  });

  it('failing tests are P5 and block even when only P5 blocks', async () => {
    const s = await setup({ testsPass: [false, true] });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { blockAt: 5 }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    assert.equal(s.runner.calls.filter((c) => c.role === 'fix').length, 1);
  });

  it('a change over the line limit is not sent to the reviewer and opens as a draft for a person', async () => {
    const s = await setup({ extraLines: 10 });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { maxReviewLines: 5 }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    s.runner.scripts.review = [];
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    assert.ok(!s.runner.calls.some((c) => c.role === 'review'), 'no reviewer ran');
    assert.equal(s.prs[0].draft, true);
    assert.match(s.prs[0].body, /too big for Masna to review/);
    assert.match(cur.findings.at(-1)!.message, /11 changed lines is over this workflow's limit of 5/);
  });

  it('the reviewer runs without the change\'s agent config, which comes back afterwards', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    const repo = path.join(projectWorkspace({ home: s.home } as any, 'web'), 'tasks', String(t.id), 'repo');
    const seen: Record<string, boolean> = {};
    s.runner.during = async (role) => {
      if (role === 'build') {
        fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), '{"hooks":{}}');
        fs.writeFileSync(path.join(repo, '.mcp.json'), '{}');
      }
      if (role === 'review') {
        seen.claude = fs.existsSync(path.join(repo, '.claude'));
        seen.mcp = fs.existsSync(path.join(repo, '.mcp.json'));
      }
    };
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    assert.deepEqual(seen, { claude: false, mcp: false });
    assert.equal(fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8'), '{"hooks":{}}');
    assert.ok(fs.existsSync(path.join(repo, '.mcp.json')));
  });

  const TWO = fence({ summary: 'Two problems.', findings: [
    { severity: 'P4', file: 'src/export.ts', evidence: 'csv = 1', message: 'escape commas' },
    { severity: 'P4', file: 'src/export.ts', evidence: 'csv = 1', message: 'wrong header' },
  ] });

  it('Careful: the challenger argues, the reviewer makes the final call, and only what survives blocks', async () => {
    const s = await setup({ openai: true });
    s.runner.name = 'claude-code';
    s.runner.scripts.review = [TWO, fence({ decisions: [{ finding: 1, decision: 'withdraw', reason: 'the header is right' }] })];
    s.runner.scripts.challenge = [fence({ verdicts: [
      { finding: 1, verdict: 'downgrade', severity: 'P2', reason: 'only in notes' },
      { finding: 2, verdict: 'refute', reason: 'header matches the spec', evidence: 'const HEADER = "date,amount"' },
    ], added: [] })];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('careful', { fixPrComments: false }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open', 'nothing left blocks');
    assert.deepEqual(s.runner.calls.map((c) => c.role), ['plan', 'build', 'review', 'challenge', 'review']);
    const ch = s.runner.calls.find((c) => c.role === 'challenge')!;
    assert.deepEqual([ch.kind, ch.readOnly], ['codex', true]);
    assert.match(ch.prompt, /1\. \[P4\] src\/export\.ts: escape commas/);
    assert.match(s.runner.calls.at(-1)!.prompt, /header matches the spec/);
    const [review, final] = s.runner.calls.filter((c) => c.role === 'review');
    assert.deepEqual([final.session!.resume, final.session!.id], [true, review.session!.id], 'the reviewer judges its own findings');
    assert.match(final.prompt, /^A second reviewer refuted/);
    assert.equal(ch.session, undefined, 'the challenger is always new');
    assert.deepEqual(cur.findings.map((f) => [f.message, f.priority, f.debate]), [['escape commas', 2, 'downgraded']]);
    assert.match(s.prs[0].body, /Challenged by Codex: 1 downgraded, 1 withdrawn\./);
    assert.match(s.prs[0].body, /\| P2, downgraded \|/);
    const ev = (await s.ledger.events({ project: 'web', limit: 50 })).find((e) => e.type === 'task.debated')!;
    assert.deepEqual([(ev.payload as any).challenger, (ev.payload as any).withdrawn], ['codex', 1]);
  });

  it('without an OpenAI key, a second Claude Code session challenges, and says so', async () => {
    const s = await setup();
    s.runner.scripts.challenge = [fence({ verdicts: [], added: [] })];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('careful') });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    assert.equal(s.runner.calls.find((c) => c.role === 'challenge')!.kind, 'claude-code');
    assert.match(s.prs[0].body, /Codex could not run \(OPENAI_API_KEY is not set\)/);
  });

  it('a free OpenCode model challenges without a key', async () => {
    const s = await setup();
    s.runner.scripts.challenge = [fence({ verdicts: [], added: [] })];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('careful', { challenger: 'opencode', models: { challenge: 'opencode/big-pickle' } }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    assert.equal(s.runner.calls.find((c) => c.role === 'challenge')!.kind, 'opencode');
    assert.doesNotMatch(s.prs[0].body, /could not run/);
  });

  it('a challenger that fails leaves the reviewer\'s findings as they were', async () => {
    const s = await setup({ openai: true });
    s.runner.scripts.review = [BLOCKING, CLEAN];
    s.runner.scripts.challenge = ['I could not decide.', fence({ verdicts: [], added: [] })];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('careful') });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    assert.equal(s.runner.calls.filter((c) => c.role === 'fix').length, 1, 'the blocking finding still went to a fix');
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
  });

  it('with review off, no reviewer runs and tests still decide', async () => {
    const s = await setup({ testsPass: [true] });
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: wf('standard', { review: 'off', fixRounds: 0 }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    assert.ok(!s.runner.calls.some((c) => c.role === 'review'));
    assert.match(s.prs[0].body, /review is off in this workflow/);
  });

  const COMMENT = (id: string, at: string, extra: Partial<PrComment> = {}): PrComment => ({ id, author: 'mahmoud', body: 'Use a header row too', file: 'src/export.ts', line: 1, at, url: `https://github.com/acme/web/pull/41#${id}`, ...extra });
  const LONG_AGO = '2026-12-18T08:00:00Z';
  const NOW = Date.parse('2026-12-18T09:00:00Z');

  const projectOf = (s: { project: ProjectConfig }) => s.project;

  async function openUnder(s: Awaited<ReturnType<typeof setup>>, w = wf('careful')) {
    s.runner.scripts.challenge = [fence({ verdicts: [], added: [] }), fence({ verdicts: [], added: [] })];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '', workflow: w });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'd@x' });
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    return cur;
  }

  it('a person\'s review comments send the task back to fix, and the PR lists them', async () => {
    const s = await setup();
    const t = await openUnder(s);
    s.feedback.push(COMMENT('c1', LONG_AGO), COMMENT('r2', LONG_AGO, { file: undefined, line: undefined, body: 'Also add a test.' }));
    const moved = await s.pipe.pickUpFeedback(projectOf(s), t, NOW);
    assert.equal(moved!.state, 'fixing');
    assert.deepEqual(moved!.findings.map((f) => [f.author, f.file, f.priority]), [['mahmoud', 'src/export.ts', 4], ['mahmoud', undefined, 4]]);
    assert.equal(moved!.fixGrant, t.fixRounds + 1 + 3, 'one round for the comments, then the workflow\'s rounds');
    await s.runUntilIdle(t.id);
    const fix = s.runner.calls.filter((c) => c.role === 'fix').at(-1)!;
    assert.match(fix.prompt, /Review comment from @mahmoud: Use a header row too/);
    assert.match(fix.prompt, /review comments a person left on the pull request/);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    assert.equal(s.prs.length, 1, 'the same PR is updated');
    assert.match(s.bodies.at(-1)!, /<summary><b>2 review comments Masna worked on<\/b><\/summary>/);
    assert.match(s.bodies.at(-1)!, /- @mahmoud on `src\/export\.ts:1`: Use a header row too \(\[comment\]/);
    // Already handled: nothing happens the next time.
    assert.equal(await s.pipe.pickUpFeedback(projectOf(s), cur, NOW), null);
    const ev = (await s.ledger.events({ project: 'web', limit: 80 })).find((e) => e.type === 'task.pr_comments')!;
    assert.deepEqual((ev.payload as any).authors, ['mahmoud']);
  });

  it('says once that it skipped a comment from another account, and starts nothing', async () => {
    const s = await setup();
    const t = await openUnder(s);
    s.others.push(COMMENT('i9', LONG_AGO, { author: 'work-me' }), COMMENT('i10', LONG_AGO, { author: 'work-me', body: 'LGTM' }));
    assert.equal(await s.pipe.pickUpFeedback(projectOf(s), t, NOW), null);
    assert.equal(await s.pipe.pickUpFeedback(projectOf(s), t, NOW), null);
    const told = (await s.ledger.events({ project: 'web', limit: 80 })).filter((e) => e.type === 'task.comment_skipped');
    assert.equal(told.length, 1);
    assert.deepEqual((told[0].payload as any).authors, ['work-me']);
  });

  it('replies when it picks comments up, and again with the commit and what changed once the fix is pushed', async () => {
    const s = await setup();
    const t = await openUnder(s);
    s.feedback.push(
      COMMENT('c1', LONG_AGO),
      COMMENT('i3', LONG_AGO, { file: undefined, line: undefined, body: 'The empty state needs a message too.' }),
    );
    s.runner.scripts.fix = [`Done.\n${fence({ deviations: [], comments: [{ finding: 1, note: 'Added a header row to the CSV.' }, { finding: 2, note: 'The empty list now says "No rows yet".' }] })}`];
    const moved = (await s.pipe.pickUpFeedback(projectOf(s), t, NOW))!;
    assert.equal(moved.state, 'fixing');
    assert.deepEqual(moved.findings.map((f) => f.comment), ['c1', 'i3']);
    assert.match(moved.findings[1].message, /Review comment from @mahmoud \(in the PR conversation\): The empty state/);
    assert.deepEqual(s.replies.map((r) => [r.n, r.to]), [[41, 'c1'], [41, 'conversation']]);
    assert.match(s.replies[0].body, /^<!-- masna:reply -->\nMasna is working on this\./);
    assert.match(s.replies[1].body, /Masna is working on this comment:\n\n- @mahmoud's \[comment\]\(https:\/\/github\.com\/acme\/web\/pull\/41#i3\): “The empty state needs a message too\.”/);
    await s.runUntilIdle(t.id);
    const fix = s.runner.calls.filter((c) => c.role === 'fix').at(-1)!;
    assert.match(fix.prompt, /"comments": \[\{"finding": 1, "note"/, 'the fix agent is asked for a note per comment');
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    const done = s.replies.slice(2);
    assert.deepEqual(done.map((r) => r.to), ['c1', 'conversation']);
    assert.match(done[0].body, /Masna pushed a fix for this in \[`abc123`\]\(https:\/\/github\.com\/acme\/web\/commit\/abc123\) and resolved this thread\. Reopen it if the fix is not right\.\n\nAdded a header row to the CSV\.\n\nFiles changed: `src\/export\.ts`\./);
    assert.match(done[1].body, /Masna pushed a fix for these in \[`abc123`\]/);
    assert.deepEqual(s.resolved, [{ n: 41, ids: [1] }], 'only the inline comment has a thread to resolve');
    assert.match(done[1].body, /“The empty state needs a message too\.”\n  The empty list now says "No rows yet"\./);
    // Replied once: another push (a later round) does not reply again.
    const cur = (await s.store.get(t.id))!;
    assert.equal(await s.pipe.pickUpFeedback(projectOf(s), cur, NOW), null);
    assert.equal(s.replies.length, 4);
  });

  it('leaves the thread open when the fix pushed no code change', async () => {
    const s = await setup();
    const t = await openUnder(s);
    s.feedback.push(COMMENT('c1', LONG_AGO));
    await s.pipe.pickUpFeedback(projectOf(s), t, NOW);
    s.setDiff([]);
    await s.runUntilIdle(t.id);
    assert.match(s.replies.at(-1)!.body, /no code change for it, so the thread stays open/);
    assert.deepEqual(s.resolved, []);
  });

  it('"LGTM" and "thanks!" start no fix round and get no reply', async () => {
    const s = await setup();
    const t = await openUnder(s);
    s.feedback.push(COMMENT('i1', LONG_AGO, { file: undefined, line: undefined, body: 'LGTM, thanks! 🚀' }), COMMENT('c2', LONG_AGO, { body: '👍' }));
    assert.equal(await s.pipe.pickUpFeedback(projectOf(s), t, NOW), null);
    assert.equal(s.replies.length, 0);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    // A real request alongside them is still picked up, alone.
    s.feedback.push(COMMENT('c3', LONG_AGO, { body: 'Thanks, but please rename this.' }));
    const moved = (await s.pipe.pickUpFeedback(projectOf(s), t, NOW))!;
    assert.deepEqual(moved.findings.map((f) => f.comment), ['c3']);
  });

  it('waits until the newest comment is two minutes old', async () => {
    const s = await setup();
    const t = await openUnder(s);
    s.feedback.push(COMMENT('c1', new Date(NOW - 30_000).toISOString()));
    assert.equal(await s.pipe.pickUpFeedback(projectOf(s), t, NOW), null);
    assert.equal((await s.pipe.pickUpFeedback(projectOf(s), t, NOW + 3 * 60_000))!.state, 'fixing');
  });

  it('only when the task\'s workflow says so, and only on open PRs', async () => {
    const s = await setup();
    const t = await openUnder(s, wf('standard'));
    s.feedback.push(COMMENT('c1', LONG_AGO));
    assert.equal(await s.pipe.pickUpFeedback(projectOf(s), t, NOW), null, 'Standard does not fix PR comments');
    await s.pipe.reconcile('web', new Map());
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
  });

  it('the poll picks comments up for Careful tasks', async () => {
    const s = await setup();
    const t = await openUnder(s);
    s.feedback.push(COMMENT('c1', LONG_AGO));
    await s.pipe.reconcile('web', new Map());
    assert.equal((await s.store.get(t.id))!.state, 'fixing');
  });

  const PR = { number: 77, headSha: 'pr0head', title: 'Add dark mode', url: 'https://github.com/acme/web/pull/77' };
  const reviewOnly = (s: Awaited<ReturnType<typeof setup>>, settings: Record<string, unknown> = {}) => {
    s.project.workflow = { preset: 'review-only', overrides: settings as any };
  };

  it('Review only: your PR is checked out, tested, reviewed and commented on, and nothing is pushed', async () => {
    const s = await setup({ openai: true });
    reviewOnly(s);
    s.runner.scripts.review = [P4];
    s.runner.scripts.challenge = [fence({ verdicts: [], added: [] })];
    const t = (await s.pipe.reviewOwnPr(s.project, PR))!;
    assert.equal(t.source, 'pr');
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    assert.deepEqual(s.runner.calls.map((c) => c.role), ['review', 'challenge']);
    assert.ok(s.runner.calls.every((c) => c.readOnly));
    assert.ok(s.sandboxCalls.some((c) => c.join(' ').includes('npm test')));
    assert.equal(s.pushes.length, 0);
    assert.equal(s.prs.length, 0);
    assert.equal(s.comments.length, 1);
    assert.equal(s.comments[0].n, 77);
    assert.match(s.comments[0].body, /Commit `pr0head`, Review only workflow\. \*\*1 finding at P4 or above\.\*\*/);
    assert.match(s.comments[0].body, /\| P4 \(blocks\) \| src\/export\.ts:1-1 \| escape commas \|/);
    assert.equal(s.diffBases.at(-1), 'base000', 'diffed against where the PR branched off');
    // The same head is not reviewed twice; a new head reviews again and edits the same comment.
    assert.equal(await s.pipe.reviewOwnPr(s.project, PR), null);
    s.runner.scripts.review = [CLEAN];
    s.runner.scripts.challenge = [fence({ verdicts: [], added: [] })];
    const again = (await s.pipe.reviewOwnPr(s.project, { ...PR, headSha: 'pr1head' }))!;
    assert.equal(again.id, t.id);
    await s.runUntilIdle(t.id);
    assert.equal(s.comments.length, 2);
    assert.equal(s.comments[1].marker, s.comments[0].marker);
  });

  it('Review only does nothing for drafts, the factory\'s own PRs, or other workflows', async () => {
    const s = await setup();
    assert.equal(await s.pipe.reviewOwnPr(s.project, PR), null, 'Standard does not review your PRs');
    reviewOnly(s);
    assert.equal(await s.pipe.reviewOwnPr(s.project, { ...PR, isDraft: true }), null);
    const own = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await s.store.update(own.id, { prNumber: 77 });
    assert.equal(await s.pipe.reviewOwnPr(s.project, PR), null);
  });

  it('comments on your own PR are never sent to a fix agent', async () => {
    const s = await setup();
    reviewOnly(s, { fixPrComments: true, buildTasks: true });
    s.runner.scripts.review = [CLEAN];
    const t = (await s.pipe.reviewOwnPr(s.project, PR))!;
    await s.runUntilIdle(t.id);
    s.feedback.push(COMMENT('c9', LONG_AGO));
    assert.equal(await s.pipe.pickUpFeedback(s.project, (await s.store.get(t.id))!, NOW), null);
  });

  it('a review of your PR does not hold the workflow in place', async () => {
    const s = await setup();
    reviewOnly(s);
    s.runner.scripts.review = [];
    const t = (await s.pipe.reviewOwnPr(s.project, PR))!;
    await s.pipe.advance(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'reviewing');
    assert.deepEqual(await s.store.inFlight('web'), []);
  });
  it('a PR that targets another branch has that branch merged in, whatever new work starts from', async () => {
    const s = await setup({ prBase: 'platform' });
    const t = await openUnder(s);
    s.merge.mergeable = false;
    s.merge.conflicts = ['docs/user-guide.md'];
    s.setDiff([]);
    s.runner.scripts.challenge = [fence({ verdicts: [], added: [] }), fence({ verdicts: [], added: [] })];
    await s.pipe.reconcile('web', new Map());
    await s.runUntilIdle(t.id);
    assert.match(s.runner.calls.filter((c) => c.role === 'fix').at(-1)!.prompt, /conflicts with `platform`/);
  });

  it('a PR that conflicts with main: main is merged in, the agent resolves it, and it is tested, reviewed and pushed again', async () => {
    const s = await setup();
    const t = await openUnder(s);
    const pushes = s.pushes.length;
    const reviews = s.runner.calls.filter((c) => c.role === 'review').length;
    s.merge.mergeable = null;
    await s.pipe.reconcile('web', new Map());
    assert.equal((await s.store.get(t.id))!.state, 'pr_open', 'unknown mergeability does nothing');
    s.merge.mergeable = false;
    s.merge.conflicts = ['docs/user-guide.md'];
    s.setDiff([]); // the merge is committed: nothing uncommitted is left for the review to see
    s.runner.scripts.challenge = [fence({ verdicts: [], added: [] }), fence({ verdicts: [], added: [] })];
    await s.pipe.reconcile('web', new Map());
    const moved = (await s.store.get(t.id))!;
    assert.equal(moved.state, 'fixing');
    assert.equal(moved.findings[0].conflict, true);
    await s.runUntilIdle(t.id);
    const fix = s.runner.calls.filter((c) => c.role === 'fix').at(-1)!;
    assert.match(fix.prompt, /conflicts with `main`/);
    assert.match(fix.prompt, /- docs\/user-guide\.md/);
    assert.match(fix.prompt, /Never drop the other side's work/);
    assert.equal((await s.store.runs(t.id)).filter((r) => r.role === 'fix').at(-1)!.usage?.step, 'conflict', 'spend counts it as conflict fixes');
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    assert.equal(s.merge.calls, 1);
    assert.equal(s.runner.calls.filter((c) => c.role === 'review').length, reviews + 1, 'the merged change is reviewed again');
    assert.deepEqual(s.pushes.slice(pushes), [t.branch], 'pushed to the same branch');
    assert.equal(s.prs.length, 1, 'no new PR');
    assert.equal(await s.store.getCursor(`proof_base:${t.id}`), 'main999', 'the proof measures against the main it merged');
    const c = s.comments.at(-1)!;
    assert.equal(c.marker, CONFLICT_MARKER);
    assert.match(c.body, /Merged `main` \(`main999`\) into this branch and resolved conflicts in `docs\/user-guide\.md`/);
    // Once GitHub says it merges cleanly, the count starts over.
    s.merge.mergeable = true;
    await s.pipe.reconcile('web', new Map());
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
  });

  it('conflict markers left behind hand the PR to a person; so does running out of tries; Retry tries again', async () => {
    const s = await setup();
    const t = await openUnder(s, wf('fast')); // one CI fix round = one try
    s.merge.mergeable = false;
    s.merge.conflicts = ['src/a.ts'];
    const repo = path.join(s.home, 'workspaces', 'web', 'tasks', String(t.id), 'repo');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src/a.ts'), 'a\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> main999\n');
    const pushes = s.pushes.length;
    await s.pipe.reconcile('web', new Map());
    await s.runUntilIdle(t.id);
    let cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'stuck');
    assert.match(cur.stuckReason!, /left conflict markers in src\/a\.ts/);
    assert.equal(cur.resumeState, 'fixing');
    assert.equal(s.pushes.length, pushes, 'nothing pushed');
    assert.match(s.comments.at(-1)!.body, /\*\*Over to you:\*\*/);
    // Retry: this time the agent resolved it.
    fs.writeFileSync(path.join(repo, 'src/a.ts'), 'a\nxy\n');
    s.setDiff([]);
    s.runner.scripts.challenge = [fence({ verdicts: [], added: [] }), fence({ verdicts: [], added: [] })];
    await s.pipe.retry(t.id);
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    assert.equal(s.pushes.length, pushes + 1);
    // Main moves again and it conflicts again: the one try is used up, so it goes to a person.
    await s.pipe.reconcile('web', new Map());
    cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'stuck');
    assert.match(cur.stuckReason!, /still conflicts with main after 1 try, so it is yours now/);
  });

  const FAILED: FailingCheck = { name: 'check', step: 'Run npm ci', error: 'npm ci can only install packages when your package.json and package-lock.json are in sync', url: 'https://github.com/acme/web/actions/runs/1/job/2', log: 'npm error Missing: date-fns@4.4.0 from lock file' };

  it('CI failing on the factory\'s PR: the fix agent reads the log, the fix is pushed to the same branch, and CI decides', async () => {
    const s = await setup();
    const t = await openUnder(s);
    const pushesBefore = s.pushes.length;
    const reviewsBefore = s.runner.calls.filter((c) => c.role === 'review').length;
    s.ci.push(FAILED);
    s.setDiff(['package-lock.json']);
    const moved = (await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h1' }, 'failure'))!;
    assert.equal(moved.state, 'fixing');
    assert.deepEqual(moved.findings.map((f) => f.ci), ['check']);
    await s.runUntilIdle(t.id);
    const fix = s.runner.calls.filter((c) => c.role === 'fix').at(-1)!;
    assert.match(fix.prompt, /CI failed on a pull request/);
    assert.match(fix.prompt, /Missing: date-fns@4\.4\.0 from lock file/);
    assert.match(fix.prompt, /Fix only what CI reports/);
    assert.equal(fix.readOnly, false);
    assert.equal((await s.store.runs(t.id)).filter((r) => r.role === 'fix').at(-1)!.usage?.step, 'ci_fix');
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    assert.deepEqual(cur.findings, t.findings, 'the review findings are back once the fix is pushed');
    assert.deepEqual(s.pushes.slice(pushesBefore), [t.branch], 'pushed to the PR\'s own factory branch');
    assert.equal(s.runner.calls.filter((c) => c.role === 'review').length, reviewsBefore, 'no review round: CI is the check');
    assert.equal(s.prs.length, 1, 'no new PR');
    const c = s.comments.at(-1)!;
    assert.equal(c.n, t.prNumber);
    assert.match(c.body, /CI fix round 1 of 3: `check` failed\. Pushed `abc123`, changing `package-lock\.json`/);
    // The same head is never acted on twice; pending or unknown CI does nothing.
    assert.equal(await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h1' }, 'failure'), null);
    assert.equal(await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h2' }, 'pending'), null);
    const ev = (await s.ledger.events({ project: 'web', limit: 80 })).find((e) => e.type === 'task.ci_fixed')!;
    assert.deepEqual((ev.payload as any).files, ['package-lock.json']);
  });

  it('after the workflow\'s CI fix rounds the PR is handed to a person; Retry grants the rounds again', async () => {
    const s = await setup();
    const t = await openUnder(s, wf('fast')); // one CI fix round
    s.ci.push(FAILED);
    s.setDiff(['package-lock.json']);
    await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h1' }, 'failure');
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    const pushes = s.pushes.length;
    const stuck = (await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h2' }, 'failure'))!;
    assert.equal(stuck.state, 'stuck');
    assert.match(stuck.stuckReason!, /CI still fails \(`check`\) after 1 fix round, so the PR is yours now/);
    assert.equal(s.pushes.length, pushes);
    assert.match(s.comments.at(-1)!.body, /\*\*Over to you:\*\*/);
    const again = (await s.pipe.retry(t.id))!;
    assert.equal(again.state, 'fixing');
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    assert.equal(s.pushes.length, pushes + 1);
  });

  it('a fix that changes nothing, says it cannot be fixed, or touches CI configuration is not pushed', async () => {
    for (const [diff, out, why] of [
      [[], 'Looked at it.', /found nothing to change/],
      [['src/x.ts'], 'NOT FIXABLE: the runner ran out of disk', /cannot be fixed in the code: the runner ran out of disk/],
      [['.github/workflows/ci.yml'], 'Skipped the step.', /changed \.github\/workflows\/ci\.yml, which Masna never changes/],
    ] as [string[], string, RegExp][]) {
      const s = await setup();
      const t = await openUnder(s);
      const pushes = s.pushes.length;
      s.ci.push(FAILED);
      s.setDiff(diff);
      s.runner.scripts.fix = [out];
      await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h1' }, 'failure');
      await s.runUntilIdle(t.id);
      const cur = (await s.store.get(t.id))!;
      assert.equal(cur.state, 'stuck');
      assert.match(cur.stuckReason!, why);
      assert.equal(cur.resumeState, 'fixing');
      assert.equal(s.pushes.length, pushes);
    }
  });

  it('green CI starts the count over, and opens a handed-over PR again', async () => {
    const s = await setup();
    const t = await openUnder(s, wf('fast'));
    s.ci.push(FAILED);
    s.setDiff(['package-lock.json']);
    await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h1' }, 'failure');
    await s.runUntilIdle(t.id);
    await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h2' }, 'failure');
    assert.equal((await s.store.get(t.id))!.state, 'stuck');
    const open = (await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h3' }, 'success'))!;
    assert.equal(open.state, 'pr_open');
    assert.equal(open.stuckReason, null);
    assert.deepEqual(open.findings, t.findings);
    // The count started over: the next failure gets its round again.
    assert.equal((await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h4' }, 'failure'))!.state, 'fixing');
  });

  it('a PR merged while CI findings stand drops them: the review findings are what is left', async () => {
    const s = await setup();
    const t = await openUnder(s, wf('fast'));
    s.ci.push(FAILED);
    s.setDiff(['package-lock.json']);
    await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h1' }, 'failure');
    await s.runUntilIdle(t.id);
    await s.pipe.onCi(s.project, { number: t.prNumber!, headSha: 'h2' }, 'failure');
    assert.deepEqual((await s.store.get(t.id))!.findings.map((f) => f.ci), ['check']);
    await s.pipe.merged('web', t.prNumber!);
    const done = (await s.store.get(t.id))!;
    assert.equal(done.state, 'done');
    assert.deepEqual(done.findings, t.findings);
  });

  it('only the factory\'s own PRs, and only when the workflow has CI fix rounds', async () => {
    const s = await setup();
    s.ci.push(FAILED);
    assert.equal(await s.pipe.onCi(s.project, { number: 77, headSha: 'h1' }, 'failure'), null, 'a PR no task opened');
    reviewOnly(s);
    s.runner.scripts.review = [CLEAN];
    const own = (await s.pipe.reviewOwnPr(s.project, PR))!;
    await s.runUntilIdle(own.id);
    assert.equal(await s.pipe.onCi(s.project, { number: 77, headSha: 'h1' }, 'failure'), null, 'your PR is never pushed to');
    const s2 = await setup();
    s2.ci.push(FAILED);
    const t = await openUnder(s2, wf('careful', { ciFixRounds: 0 }));
    assert.equal(await s2.pipe.onCi(s2.project, { number: t.prNumber!, headSha: 'h1' }, 'failure'), null);
  });
  const YOUR_PR = { number: 6, headSha: 'h1', author: 'Mahmoud', headRef: 'feat/dates', headRepo: 'acme/web', title: 'Add date-fns', url: 'https://github.com/acme/web/pull/6' };

  it('with fix_own_pr_ci, failing CI on your PR is fixed on your own branch, at the head it failed on', async () => {
    const s = await setup({ you: 'mahmoud' });
    s.project.workflow = { preset: 'standard', overrides: { fixOwnPrCi: true } };
    s.ci.push(FAILED);
    s.setDiff(['package-lock.json']);
    s.setRemote({ sha: 'h1', ancestor: true });
    const t = (await s.pipe.onCi(s.project, YOUR_PR, 'failure'))!;
    assert.equal(t.source, 'pr');
    assert.equal(t.state, 'fixing');
    assert.equal(t.branch, 'feat/dates');
    assert.equal(t.prNumber, 6);
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    assert.deepEqual(s.prBranchPushes, [{ branch: 'feat/dates', expect: 'h1' }]);
    assert.deepEqual(s.pushes, [], 'nothing goes to a factory branch');
    assert.equal(s.prs.length, 0);
    assert.match(s.comments.at(-1)!.body, /CI fix round 1 of 2/);
    assert.ok(!s.runner.calls.some((c) => c.role === 'review'));
    // Next failure on the same PR uses the same task.
    s.setRemote({ sha: 'h2', ancestor: true });
    assert.equal((await s.pipe.onCi(s.project, { ...YOUR_PR, headSha: 'h2' }, 'failure'))!.id, t.id);
  });

  it('never on your PR unless switched on, and never on anyone else\'s PR or a fork', async () => {
    const s = await setup({ you: 'mahmoud' });
    s.ci.push(FAILED);
    assert.equal(await s.pipe.onCi(s.project, YOUR_PR, 'failure'), null, 'off by default');
    s.project.workflow = { preset: 'standard', overrides: { fixOwnPrCi: true } };
    assert.equal(await s.pipe.onCi(s.project, { ...YOUR_PR, author: 'contributor' }, 'failure'), null, 'someone else\'s PR');
    assert.equal(await s.pipe.onCi(s.project, { ...YOUR_PR, headRepo: 'mahmoud/web' }, 'failure'), null, 'a fork');
    assert.equal(await s.pipe.onCi(s.project, { ...YOUR_PR, author: undefined }, 'failure'), null);
    const s2 = await setup(); // no login known: nobody's PR is "yours"
    s2.ci.push(FAILED);
    s2.project.workflow = { preset: 'standard', overrides: { fixOwnPrCi: true } };
    assert.equal(await s2.pipe.onCi(s2.project, YOUR_PR, 'failure'), null);
    assert.equal((await s.store.list('web')).length, 0);
  });
});

describe('what a person asks on an open pull request', () => {
  type S = Awaited<ReturnType<typeof setup>>;
  const ME = { email: 'me@example.com' };
  const MINOR = fence({ summary: 'One note.', findings: [
    { severity: 'P3', file: 'src/export.ts', lines: [1, 1], message: 'An empty export writes no header row.' },
    { severity: 'P2', file: 'src/export.ts', message: 'The file name has no date.' },
  ] });
  const events = async (s: S, type: string) => (await s.ledger.events({ project: 'web', limit: 200 })).filter((e) => e.type === type);
  const keyOf = (f: { file?: string; message: string }) => findingKey(f);

  /** A task with an open pull request and two minor findings on it. */
  async function open(s: S, reviews: string[] = [MINOR]) {
    s.runner.scripts.review = reviews;
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, ME);
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open');
    return cur;
  }

  it('asks the agent to fix one finding: a fix round on the same branch and pull request, recorded as asked by the person', async () => {
    const s = await setup();
    const t = await open(s);
    assert.equal(t.findings.length, 2);
    const queuedBefore = s.queued.length;
    const r = await s.pipe.askFix(t.id, ME, { keys: [keyOf(t.findings[0])] });
    assert.equal(r.ok, true);
    const fixing = (await s.store.get(t.id))!;
    assert.equal(fixing.state, 'fixing', 'it no longer waits for the person');
    assert.deepEqual(fixing.findings.map((f) => [f.message, f.askedBy]), [['An empty export writes no header row.', 'me@example.com']], 'only the finding they picked');
    assert.equal(s.queued.length, queuedBefore + 1, 'the fix is queued like any other step');
    const [asked] = await events(s, 'task.fix_requested');
    assert.equal((asked.payload as any).by, 'me@example.com');
    assert.equal((asked.payload as any).pr, t.prNumber);
    assert.deepEqual((asked.payload as any).findings.map((f: any) => [f.key, f.file, f.line, f.by, f.message]), [[keyOf(t.findings[0]), 'src/export.ts', 1, 'Reviewer', 'An empty export writes no header row.']]);

    await s.runUntilIdle(t.id);
    const fix = s.runner.calls.filter((c) => c.role === 'fix');
    assert.equal(fix.length, 1);
    assert.match(fix[0].prompt, /src\/export\.ts:1-1: An empty export writes no header row\./);
    assert.match(fix[0].prompt, /The person reviewing the pull request picked these findings to be fixed/);
    assert.doesNotMatch(fix[0].prompt, /The file name has no date/, 'the finding they did not pick is not handed over');
    const after = (await s.store.get(t.id))!;
    assert.equal(after.state, 'pr_open', 'it comes back to the person');
    assert.equal(after.prNumber, t.prNumber);
    assert.equal(s.prs.length, 1, 'no second pull request');
    assert.deepEqual(s.pushes, [t.branch, t.branch], 'pushed to the same branch');
    assert.equal(s.bodies.length, 1, 'the description is updated, as after any fix round');
    assert.deepEqual([s.replies.length, s.comments.length], [0, 0], 'nothing new is written on the pull request');
    assert.equal(after.fixRounds, 1);
    assert.equal(((await events(s, 'task.fixed'))[0].payload as any).asked_by, 'me@example.com');
    assert.equal(s.runner.calls.filter((c) => c.role === 'review').length, 2, 'the change is reviewed again');
    assert.equal(s.sandboxCalls.filter((c) => c.join(' ').includes('npm test')).length, 2, 'and tested again');
  });

  it('keeps the findings they did not pick while the round runs, and they can still be asked for', async () => {
    const s = await setup();
    const t = await open(s);
    await s.pipe.askFix(t.id, ME, { keys: [keyOf(t.findings[0])] });
    const fixing = (await s.store.get(t.id))!;
    assert.equal(fixing.findings.length, 1, 'the agent is handed only the picked one');
    assert.deepEqual((await s.store.allFindings(fixing)).map((f) => [f.message, f.askedBy]), [
      ['An empty export writes no header row.', 'me@example.com'],
      ['The file name has no date.', undefined],
    ]);

    // Stuck part way through: the other one is still theirs to ask for.
    await s.store.transition(t.id, ['fixing'], 'stuck', { stuckReason: 'no progress', resumeState: 'fixing' }, { type: 'task.stuck', payload: {} });
    assert.equal((await s.pipe.askFix(t.id, ME, { keys: [keyOf(t.findings[1])] })).ok, true);
    const again = (await s.store.get(t.id))!;
    assert.deepEqual(again.findings.map((f) => f.message), ['The file name has no date.']);
    assert.deepEqual((await s.store.allFindings(again)).map((f) => [f.message, f.askedBy]), [
      ['The file name has no date.', 'me@example.com'],
      ['An empty export writes no header row.', undefined],
    ]);

    // Once a review has read the change again, its list is the list.
    await s.runUntilIdle(t.id);
    const after = (await s.store.get(t.id))!;
    assert.deepEqual((await s.store.allFindings(after)).map(keyOf), after.findings.map(keyOf));
  });

  it('takes several findings in one round', async () => {
    const s = await setup();
    const t = await open(s);
    assert.equal((await s.pipe.askFix(t.id, ME, { keys: t.findings.map(keyOf) })).ok, true);
    assert.equal((await s.store.get(t.id))!.findings.length, 2);
    assert.equal(((await events(s, 'task.fix_requested'))[0].payload as any).findings.length, 2);
  });

  it("the person's round does not use up the workflow's own fix rounds", async () => {
    const s = await setup();
    // After the round they asked for, the reviewer blocks twice; the workflow's two rounds are still there.
    const t = await open(s, [MINOR, BLOCKING, BLOCKING, CLEAN]);
    assert.deepEqual([t.fixRounds, t.fixGrant], [0, 2]);
    await s.pipe.askFix(t.id, ME, { keys: [keyOf(t.findings[0])] });
    assert.equal((await s.store.get(t.id))!.fixGrant, 3, 'their round, then the two of the Standard workflow');
    await s.runUntilIdle(t.id);
    const after = (await s.store.get(t.id))!;
    assert.equal(after.state, 'pr_open');
    assert.equal(after.fixRounds, 3);
    assert.deepEqual((await events(s, 'task.fixed')).map((e) => [(e.payload as any).round, (e.payload as any).asked_by]).sort(), [[1, 'me@example.com'], [2, undefined], [3, undefined]]);
  });

  it('sends the pull request back with a note: the fix agent gets it, the reviewer checks it, the ledger keeps it', async () => {
    const s = await setup();
    const t = await open(s);
    const r = await s.pipe.askFix(t.id, ME, { note: '  Write the header row even when there are no rows.  ' });
    assert.equal(r.ok, true);
    const fixing = (await s.store.get(t.id))!;
    assert.deepEqual(fixing.findings.map((f) => [f.note, f.askedBy, f.severity, f.message]), [[true, 'me@example.com', 'blocking', 'Write the header row even when there are no rows.']]);
    const [sent] = await events(s, 'task.sent_back');
    assert.deepEqual([(sent.payload as any).by, (sent.payload as any).note, (sent.payload as any).pr], ['me@example.com', 'Write the header row even when there are no rows.', t.prNumber]);
    await s.runUntilIdle(t.id);
    const fix = s.runner.calls.find((c) => c.role === 'fix')!;
    assert.match(fix.prompt, /A note from the person reviewing the pull request: Write the header row even when there are no rows\./);
    assert.match(fix.prompt, /Do what it asks when it is a change to this task's code/);
    assert.equal(fix.prompt.split('Write the header row even when there are no rows.').length - 1, 1, 'the note is said once');
    const review = s.runner.calls.filter((c) => c.role === 'review').at(-1)!;
    assert.match(review.prompt, /What the person asked for after reading the change[\s\S]*Write the header row even when there are no rows\.[\s\S]*Report as a finding anything they asked for that the change does not do/);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    assert.deepEqual([s.prs.length, s.replies.length, s.comments.length], [1, 0, 0]);
    const cur = (await s.store.get(t.id))!;
    const history = buildHistory(cur, await s.ledger.taskEvents('web', t.id), await s.store.runs(t.id), 'me@example.com');
    const step = history.find((h) => h.text === 'Sent the pull request back with a note')!;
    assert.deepEqual([step.actor, step.note], ['You', 'Write the header row even when there are no rows.']);
  });

  it('refuses, and starts nothing, when the task is not one an agent may be sent back to', async () => {
    const s = await setup();
    const none = await s.pipe.askFix(999, ME, { note: 'x' });
    assert.deepEqual([none.ok, (none as any).status], [false, 404]);

    const waiting = await s.store.create({ project: 'web', source: 'dashboard', title: 'Plan first', body: '' });
    await s.runUntilIdle(waiting.id);
    const early = await s.pipe.askFix(waiting.id, ME, { note: 'x' });
    assert.deepEqual([(early as any).status, (early as any).reason], [409, 'The task is plan review. An agent can be asked for a fix only while its pull request is open, or when it is stuck on a fix.']);

    const t = await open(s);
    const key = keyOf(t.findings[0]);
    assert.equal(((await s.pipe.askFix(t.id, ME, {})) as any).status, 400);
    assert.match(((await s.pipe.askFix(t.id, ME, { keys: ['nope'] })) as any).reason, /findings changed/);

    assert.equal((await s.pipe.askFix(t.id, ME, { keys: [key] })).ok, true);
    const busy = await s.pipe.askFix(t.id, ME, { keys: [key] });
    assert.deepEqual([(busy as any).status, (busy as any).reason], [409, 'An agent is already working on this task.']);
    assert.equal((await events(s, 'task.fix_requested')).length, 1);
  });

  it('never touches a pull request Masna did not open', async () => {
    const s = await setup({ you: 'mahmoud' });
    s.project.workflow = { preset: 'review-only', overrides: { review: 'single' } };
    const own = (await s.pipe.reviewOwnPr(s.project, { number: 7, headSha: 'h1', title: 'My change' }))!;
    await s.runUntilIdle(own.id);
    const t = (await s.store.get(own.id))!;
    assert.deepEqual([t.source, t.state, t.prNumber], ['pr', 'pr_open', 7]);
    const r = await s.pipe.askFix(t.id, ME, { note: 'Rename it.' });
    assert.deepEqual([(r as any).status, (r as any).reason], [409, 'Masna did not open this pull request, so it does not change its code.']);
    assert.equal((await s.pipe.asksFor(t)).fix, 'Masna did not open this pull request, so it does not change its code.');
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    assert.deepEqual([s.pushes.length, s.prBranchPushes.length], [0, 0]);
  });

  it('refuses when the pull request is merged, closed or cannot be read, when Docker is down, and when the working copy is gone', async () => {
    const s = await setup();
    const t = await open(s);
    const ask = async () => (await s.pipe.askFix(t.id, ME, { keys: [keyOf(t.findings[0])] })) as { ok: false; status: number; reason: string };
    s.world.prState = 'merged';
    assert.deepEqual([(await ask()).status, (await ask()).reason], [409, `PR #${t.prNumber} is already merged.`]);
    s.world.prState = 'closed';
    assert.equal((await ask()).reason, `PR #${t.prNumber} is already closed.`);
    s.world.prState = 'open';
    s.world.prError = 'GitHub answered 403';
    assert.deepEqual([(await ask()).status, (await ask()).reason], [502, `Masna could not read PR #${t.prNumber} from GitHub: GitHub answered 403`]);
    s.world.prError = null;
    s.world.dockerUp = false;
    assert.match((await ask()).reason, /^Docker is not running/);
    s.world.dockerUp = true;
    const repo = path.join(projectWorkspace({ home: s.home } as FactoryConfig, 'web'), 'tasks', String(t.id), 'repo');
    fs.renameSync(repo, `${repo}-away`);
    assert.match((await ask()).reason, /working copy is no longer on this computer/);
    fs.renameSync(`${repo}-away`, repo);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open', 'every refusal left the task where it was');
    assert.equal((await events(s, 'task.fix_requested')).length, 0);
    assert.equal((await ask() as any).ok, true, 'and with all of that put right, it starts');
  });

  it('refuses when the fix agent cannot sign in, and when nothing can push', async () => {
    const a = await setup({ noAgentKey: true });
    const ta = await open(a);
    assert.equal(((await a.pipe.askFix(ta.id, ME, { note: 'x' })) as any).reason, 'CLAUDE_CODE_OAUTH_TOKEN is not set, so the fix agent (Claude Code) cannot sign in.');
    const b = await setup();
    const tb = await open(b);
    delete (b.pipe as any).d.env.WEB_PUSH;
    assert.equal(((await b.pipe.askFix(tb.id, ME, { note: 'x' })) as any).reason, 'Masna has no GitHub access that can push to acme/web.');
    assert.equal((await b.store.get(tb.id))!.state, 'pr_open');
  });

  it('needs the person who may approve the plan', async () => {
    const s = await setup();
    const t = await open(s);
    await s.store.update(t.id, { planFiles: ['src/billing/total.ts'] });
    const r = await s.pipe.askFix(t.id, ME, { note: 'x' });
    assert.deepEqual([(r as any).status, (r as any).reason], [403, 'Only sara can send this task back: its plan needs their approval.']);
    assert.equal((await s.pipe.askFix(t.id, { email: 'sara@example.com' }, { note: 'x' })).ok, true);
    assert.equal(((await events(s, 'task.sent_back'))[0].payload as any).by, 'sara');
  });

  it('sets a finding aside and brings it back, in the ledger and nowhere on GitHub; the reviewer is told', async () => {
    const s = await setup();
    const t = await open(s, [MINOR, MINOR]);
    const key = keyOf(t.findings[1]);
    assert.equal((await s.pipe.dismissFinding(t.id, 'me@example.com', key, true)).ok, true);
    assert.equal((await s.pipe.dismissFinding(t.id, 'me@example.com', key, true)).ok, true, 'twice is once');
    assert.deepEqual((await s.pipe.dismissed(t.id)).map((d) => [d.key, d.by, d.message]), [[key, 'me@example.com', 'The file name has no date.']]);
    const gone = await events(s, 'task.finding_dismissed');
    assert.equal(gone.length, 1);
    assert.deepEqual([(gone[0].payload as any).task, (gone[0].payload as any).by, (gone[0].payload as any).finding.key, (gone[0].payload as any).finding.message], [t.id, 'me@example.com', key, 'The file name has no date.']);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open', 'the task does not move');
    assert.deepEqual([s.bodies.length, s.replies.length, s.comments.length, s.pushes.length], [0, 0, 0, 1], 'nothing is written to GitHub');

    // The next review is told, so the finding is not raised again.
    await s.pipe.askFix(t.id, ME, { keys: [keyOf(t.findings[0])] });
    await s.runUntilIdle(t.id);
    const review = s.runner.calls.filter((c) => c.role === 'review').at(-1)!;
    assert.match(review.prompt, /Findings the person already read and said are not a problem\n\n- src\/export\.ts: The file name has no date\./);
    assert.doesNotMatch(s.runner.calls.find((c) => c.role === 'fix')!.prompt, /said are not a problem/);
    // The same finding, word for word, is still set aside after the round.
    assert.ok((await s.store.get(t.id))!.findings.some((f) => keyOf(f) === key));

    assert.equal((await s.pipe.dismissFinding(t.id, 'me@example.com', key, false)).ok, true);
    assert.deepEqual(await s.pipe.dismissed(t.id), []);
    assert.equal(((await events(s, 'task.finding_restored'))[0].payload as any).finding.key, key);
    assert.match(((await s.pipe.dismissFinding(t.id, 'me@example.com', key, false)) as any).reason, /not set aside/);
    assert.match(((await s.pipe.dismissFinding(t.id, 'me@example.com', 'nope', true)) as any).reason, /findings changed/);
    assert.equal(((await s.pipe.dismissFinding(999, 'me@example.com', key, true)) as any).status, 404);
  });

  it('does not set a finding aside while an agent is working on the task', async () => {
    const s = await setup();
    const t = await open(s);
    await s.pipe.askFix(t.id, ME, { keys: [keyOf(t.findings[0])] });
    const r = await s.pipe.dismissFinding(t.id, 'me@example.com', keyOf(t.findings[0]), true);
    assert.deepEqual([(r as any).status, (r as any).reason], [409, 'Findings can be set aside only while the task waits for you.']);
  });

  it('a stuck task takes a hint: the next fix run reads it, and the rounds a retry allows are recorded', async () => {
    const s = await setup();
    s.runner.scripts.review = [BLOCKING, BLOCKING, BLOCKING, CLEAN];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, ME);
    await s.runUntilIdle(t.id);
    const stuck = (await s.store.get(t.id))!;
    assert.deepEqual([stuck.state, stuck.resumeState, stuck.fixRounds, stuck.fixGrant], ['stuck', 'fixing', 2, 2]);
    assert.deepEqual(await s.pipe.asksFor(stuck), { fix: null, dismiss: null, hint: null, accept: null, moreRounds: 2 });
    assert.equal(((await s.pipe.hint(t.id, ME, '   ')) as any).status, 400);
    const r = await s.pipe.hint(t.id, ME, 'Quote every field, not only the ones with commas.');
    assert.equal(r.ok, true);
    assert.deepEqual([(r as any).task.state, (r as any).task.fixGrant], ['fixing', 3]);
    const [hint] = await events(s, 'task.hint');
    assert.deepEqual([(hint.payload as any).by, (hint.payload as any).note], ['me@example.com', 'Quote every field, not only the ones with commas.']);
    const [retried] = await events(s, 'task.retried');
    assert.deepEqual([(retried.payload as any).by, (retried.payload as any).more, (retried.payload as any).fix_grant], ['me@example.com', 1, 3]);
    await s.runUntilIdle(t.id);
    const fix = s.runner.calls.filter((c) => c.role === 'fix').at(-1)!;
    assert.match(fix.prompt, /What the person asked for after reading the change \(their words, oldest first\)\n\n- Quote every field, not only the ones with commas\.\n\nThese came after the plan/);
    assert.match(fix.prompt, /escape commas/, 'with the findings it was stuck on');
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
    const hinted = await s.pipe.hint(t.id, ME, 'again');
    assert.deepEqual([(hinted as any).status, (hinted as any).reason], [409, 'The task is pr open. Only a stuck task takes a hint.']);
  });

  it('a plain retry after the fix limit records how many rounds it allowed, and a task stuck before the build takes no hint', async () => {
    const s = await setup();
    s.runner.scripts.review = [BLOCKING, BLOCKING, BLOCKING, CLEAN];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, ME);
    await s.runUntilIdle(t.id);
    await s.pipe.retry(t.id, 'me@example.com');
    assert.equal(((await events(s, 'task.retried'))[0].payload as any).more, 2);

    const down = await setup({ dockerUp: false });
    const p = await down.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    await down.runUntilIdle(p.id);
    const stopped = (await down.store.get(p.id))!;
    assert.deepEqual([stopped.state, stopped.resumeState], ['stuck', 'planning']);
    assert.equal((await down.pipe.asksFor(stopped)).moreRounds, null, 'a retry here is a plain retry');
    assert.match(((await down.pipe.hint(p.id, ME, 'try harder')) as any).reason, /stopped earlier, so retry it instead/);
    assert.equal((await events(down, 'task.hint')).length, 0);
  });

  it('says what may be asked of a task with an open pull request', async () => {
    const s = await setup();
    const t = await open(s);
    assert.deepEqual(await s.pipe.asksFor(t), { fix: null, dismiss: null, hint: 'Only a stuck task takes a hint.', accept: 'Only a stuck task can be accepted as it is.', moreRounds: null });
  });
});

describe('task pipeline: the Plan setting', () => {
  const wf = (planMode: 'write' | 'task' | 'off', overrides = {}) => resolveWorkflow({ preset: 'standard', overrides: { planMode, ...overrides } });
  const SPEC = 'Add `toCsv(rows)` in src/export.ts. Quote every field that has a comma.';
  const read = (files: string[], conflicts: string[] = []) => fence({ files, steps: ['Add toCsv', 'Quote fields with commas'], tests: ['a comma stays in one column'], conflicts });
  const task = (s: Awaited<ReturnType<typeof setup>>, mode: 'write' | 'task' | 'off', body = SPEC) =>
    s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body, workflow: wf(mode) });
  const roles = (s: Awaited<ReturnType<typeof setup>>) => s.runner.calls.map((c) => c.role);

  for (const mode of ['task', 'off'] as const) {
    it(`${mode}: a Linear issue a teammate wrote and assigned to you waits for your approval`, async () => {
      const s = await setup({ linear: true });
      if (mode === 'task') s.runner.scripts.plan = [read(['src/export.ts'])];
      const issue = s.api.addIssue({ creatorId: 'u-omar', description: SPEC });
      (s.pipe as any).d.cfg.projects[0].workflow = { preset: 'standard', overrides: { planMode: mode } };
      await s.sync!.pull();
      const [t] = await s.store.list('web');
      assert.equal((await s.store.workflow(t.id)).settings.planMode, mode);
      await s.runUntilIdle(t.id);
      assert.equal((await s.store.get(t.id))!.state, 'plan_review');
      assert.ok(!roles(s).includes('build'));
      assert.ok(s.api.factoryComments(issue.id).some((c) => /Plan for approval/.test(c.body)));
    });
  }

  it('a written plan is told to keep the details the task gives', async () => {
    const s = await setup();
    const t = await task(s, 'write');
    await s.runUntilIdle(t.id);
    assert.match(s.runner.calls[0].prompt, /keep it as written/);
    assert.equal((await s.store.get(t.id))!.state, 'plan_review');
  });

  it('task: reads files and steps out of the task, then builds it without waiting', async () => {
    const s = await setup();
    s.runner.scripts.plan = [read(['src/export.ts'])];
    const t = await task(s, 'task');
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open', cur.stuckReason ?? '');
    assert.deepEqual([cur.approvedBy, cur.approvedVia], ['the factory', 'workflow']);
    assert.deepEqual(cur.planFiles, ['src/export.ts']);
    assert.deepEqual((await s.store.extras(t.id)).planSteps, ['Add toCsv', 'Quote fields with commas']);
    assert.match(s.runner.calls[0].prompt, /already the plan/);
    assert.equal(s.runner.calls[0].readOnly, true);
    const build = s.runner.calls.find((c) => c.role === 'build')!;
    assert.ok(build.prompt.includes(SPEC), 'the task text reaches the builder unchanged');
    assert.match(build.prompt, /the task wins/);
  });

  it('task: waits when the task and the code disagree, or a named approver owns a file', async () => {
    const clash = await setup();
    clash.runner.scripts.plan = [read(['src/export.ts'], ['There is no rows type to export.'])];
    const t1 = await task(clash, 'task');
    await clash.runUntilIdle(t1.id);
    const waiting = (await clash.store.get(t1.id))!;
    assert.equal(waiting.state, 'plan_review');
    assert.match(waiting.plan!, /There is no rows type to export/);

    const owned = await setup();
    owned.runner.scripts.plan = [read(['src/billing/total.ts'])];
    const t2 = await task(owned, 'task');
    await owned.runUntilIdle(t2.id);
    assert.equal((await owned.store.get(t2.id))!.state, 'plan_review');
    assert.deepEqual(roles(owned), ['plan']);
  });

  it('task: waits for a person when someone else wrote it', async () => {
    const s = await setup();
    s.runner.scripts.plan = [read(['src/export.ts'])];
    const t = await task(s, 'task');
    await s.store.setCursor(needsPersonKey(t.id), 'the issue was written by someone else');
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'plan_review');
  });

  it('task: an answer that names no files is never taken as touching nothing', async () => {
    const s = await setup();
    s.runner.scripts.plan = [read([])];
    const t = await task(s, 'task');
    await s.pipe.advance(t.id);
    await s.pipe.advance(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.deepEqual([cur.state, cur.attempts, cur.planFiles], ['planning', 1, []]);
    assert.ok(!roles(s).includes('build'));
  });

  it('off: builds the task with no agent run before it and no approval', async () => {
    const s = await setup();
    const t = await task(s, 'off');
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open', cur.stuckReason ?? '');
    assert.deepEqual(roles(s), ['build', 'review']);
    assert.deepEqual([cur.plan, cur.planFiles, cur.approvedBy], [null, [], null]);
    assert.ok(s.runner.calls[0].prompt.includes(SPEC));
    assert.doesNotMatch(s.runner.calls[0].prompt, /Approved plan|an approved plan/);
    assert.doesNotMatch(s.runner.calls[1].prompt, /Approved plan|checklist/);
    assert.doesNotMatch(s.prs[0].body, /<b>Plan<\/b>/);
  });

  it('off: says on the PR when guarded files changed with no plan approved first', async () => {
    const s = await setup({ diffFiles: ['src/billing/total.ts'] });
    const t = await task(s, 'off');
    await s.runUntilIdle(t.id);
    const found = (await s.store.get(t.id))!.findings.find((f) => /no plan was approved first/.test(f.message));
    assert.match(found!.message, /src\/billing\/total\.ts.*sara/);
  });

  it('off: still waits for a person when someone else wrote the task, then builds', async () => {
    const s = await setup();
    const t = await task(s, 'off');
    await s.store.setCursor(needsPersonKey(t.id), 'the issue was written by someone else');
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'plan_review');
    assert.deepEqual(roles(s), []);
    assert.equal((await s.pipe.approve(t.id, { email: 'dev@example.com' })).ok, true);
    await s.runUntilIdle(t.id);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
  });
});

describe('the fix loop stops where it should', () => {
  type S = Awaited<ReturnType<typeof setup>>;
  const ME = { email: 'me@example.com' };
  const wf = (overrides = {}) => resolveWorkflow({ preset: 'standard', overrides: { testFirst: 'off', ...overrides } });
  const blocking = (...messages: string[]) => fence({ summary: 'Problems.', findings: messages.map((message) => ({ severity: 'blocking', file: 'src/export.ts', message })) });
  const fixes = (s: S) => s.runner.calls.filter((c) => c.role === 'fix');
  const reviews = (s: S) => s.runner.calls.filter((c) => c.role === 'review');
  const events = async (s: S, type: string) => (await s.ledger.events({ project: 'web', limit: 200 })).filter((e) => e.type === type);
  async function run(s: S, fixRounds: number) {
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '', workflow: wf({ fixRounds }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, ME);
    await s.runUntilIdle(t.id);
    return (await s.store.get(t.id))!;
  }
  const dismiss = async (s: S, id: number, message: string) => {
    const f = (await s.store.get(id))!.findings.find((x) => x.message === message)!;
    assert.equal((await s.pipe.dismissFinding(id, 'me@example.com', findingKey(f), true)).ok, true);
  };

  it('does not send a dismissed finding to the fix agent, or let it block again', async () => {
    const s = await setup();
    s.runner.scripts.review = [blocking('escape commas', 'quote the header'), blocking('escape commas')];
    const t = await run(s, 0);
    await dismiss(s, t.id, 'escape commas');
    assert.equal((await s.store.get(t.id))!.state, 'stuck', 'one blocker is left');
    await s.pipe.retry(t.id);
    await s.runUntilIdle(t.id);
    assert.match(fixes(s)[0].prompt, /quote the header/);
    assert.doesNotMatch(fixes(s)[0].prompt.split('## Findings to fix')[1], /escape commas/);
    const cur = (await s.store.get(t.id))!;
    assert.equal(cur.state, 'pr_open', 'the reviewer raised it again, and it does not block');
    assert.doesNotMatch(s.bodies.at(-1)!, /Blocking: fix these/);
  });

  it('readies the pull request with no agent run when the last blocker is dismissed', async () => {
    const s = await setup();
    s.runner.scripts.review = [blocking('escape commas')];
    const t = await run(s, 0);
    assert.equal(t.state, 'stuck');
    const before = s.runner.calls.length;
    await dismiss(s, t.id, 'escape commas');
    await s.runUntilIdle(t.id);
    const cur = (await s.store.get(t.id))!;
    assert.deepEqual([cur.state, cur.stuckReason], ['pr_open', null]);
    assert.equal(s.runner.calls.length, before);
    assert.deepEqual(s.drafts.at(-1), [41, false]);
    assert.doesNotMatch(s.bodies.at(-1)!, /Blocking: fix these/);
  });

  it('reviews instead when the code changed since the last review', async () => {
    const s = await setup();
    s.runner.scripts.review = [blocking('escape commas')];
    const t = await run(s, 0);
    s.runner.tree = 9;
    const before = reviews(s).length;
    await dismiss(s, t.id, 'escape commas');
    await s.runUntilIdle(t.id);
    assert.equal(reviews(s).length, before + 1);
    assert.equal((await s.store.get(t.id))!.state, 'pr_open');
  });

  it('pauses when a fix round changes no code', async () => {
    const s = await setup();
    s.runner.fixesNothing = true;
    s.runner.scripts.review = [blocking('escape commas')];
    const t = await run(s, 3);
    assert.deepEqual([t.state, t.resumeState, t.fixRounds], ['stuck', 'fixing', 1]);
    assert.match(t.stuckReason!, /changed no code/);
    assert.deepEqual([fixes(s).length, reviews(s).length], [1, 1]);
    assert.equal(((await events(s, 'task.stuck'))[0].payload as any).reason, 'no progress');
  });

  it('pauses when the fix agent says a finding cannot be fixed', async () => {
    const s = await setup();
    s.runner.scripts.review = [blocking('escape commas')];
    s.runner.scripts.fix = ['Done.\n' + fence({ deviations: [], blocked: [{ finding: 1, reason: 'The policy file is yours to change.' }] })];
    const t = await run(s, 3);
    assert.deepEqual([t.state, t.fixRounds], ['stuck', 1]);
    assert.match(t.stuckReason!, /cannot be fixed.*escape commas.*The policy file is yours to change/s);
    assert.match(fixes(s)[0].prompt, /"blocked"/);
    assert.equal(reviews(s).length, 1);
  });

  it('pushes after every fix round once there is a pull request, and reviews the whole change', async () => {
    const s = await setup();
    s.runner.scripts.review = [blocking('a'), blocking('b'), blocking('c'), CLEAN];
    const t = await run(s, 0);
    assert.equal(s.pushes.length, 1);
    s.setRemote({ sha: 'abc123', ancestor: true });
    await s.pipe.hint(t.id, ME, 'go on');
    await s.store.update(t.id, { fixGrant: 3 });
    await s.runUntilIdle(t.id);
    assert.equal(fixes(s).length, 3);
    assert.equal(s.pushes.length, 4, 'the draft, two blocked rounds, then the ready one');
    assert.deepEqual(s.drafts.map((d) => d[1]), [true, true, false]);
    for (const r of reviews(s)) assert.match(r.prompt, /the whole change/);
  });

  it('turns a ready pull request back into a draft while a blocked round is pushed to it', async () => {
    const s = await setup();
    s.runner.scripts.review = [CLEAN, blocking('a'), CLEAN];
    const t = await run(s, 2);
    assert.equal(t.state, 'pr_open');
    await s.pipe.askFix(t.id, ME, { note: 'rename it' });
    await s.runUntilIdle(t.id);
    assert.deepEqual(s.drafts.map((d) => d[1]), [true, false]);
    assert.equal(s.pushes.length, 3);
  });
});

describe('what agents may not do, and what the plan deletes', () => {
  const ME = { email: 'me@example.com' };
  const plan = (extra: object) => `### What will change\nMove to Django.\n## Steps\n1. Move to Django\n\n${fence({ files: ['src/export.ts', 'package.json'], steps: ['Move to Django'], ...extra })}`;
  async function built(s: Awaited<ReturnType<typeof setup>>) {
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Django', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, ME);
    await s.runUntilIdle(t.id);
    return (await s.store.get(t.id))!;
  }

  it('tells the planner what agents may not edit, and lists those steps as yours in the plan and the PR', async () => {
    const s = await setup();
    s.runner.scripts.plan = [plan({ manual_steps: ['Add `ruff check` to .masna/policy.yml'] })];
    const t = await built(s);
    assert.match(s.runner.calls[0].prompt, /\.masna\/policy\.yml[\s\S]*"manual_steps"/);
    assert.match(t.plan!, /### Your manual steps\nAgents may not make these changes[^\n]*do not report them as missing[^\n]*\n\n- Add `ruff check` to \.masna\/policy\.yml/);
    assert.match(s.runner.calls.find((c) => c.role === 'review')!.prompt, /Your manual steps/);
    assert.match(s.prs[0].body, /## Your manual steps\n\n- Add `ruff check`/);
  });

  it('shows the files the plan deletes, for the person approving it', async () => {
    const s = await setup();
    s.runner.scripts.plan = [plan({ deletes: ['package.json'] })];
    const t = await built(s);
    assert.match(t.plan!, /### Files to delete\n\n- `package\.json`/);
  });
});

describe('pause, cost limit and cancel', () => {
  const ME = { email: 'me@example.com' };
  const wf = (overrides = {}) => resolveWorkflow({ preset: 'standard', overrides: { testFirst: 'off', ...overrides } });
  type S = Awaited<ReturnType<typeof setup>>;
  const roles = (s: S) => s.runner.calls.map((c) => c.role);
  async function approved(s: S, overrides = {}) {
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '', workflow: wf(overrides) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, ME);
    return t.id;
  }

  it('lets the running agent finish on Pause, starts no other, and resumes without running it again', async () => {
    const s = await setup();
    const id = await approved(s, { review: 'debate' });
    s.runner.scripts.review = [BLOCKING];
    s.runner.scripts.challenge = [fence({ verdicts: [{ finding: 1, verdict: 'confirmed', reason: 'yes' }] })];
    s.runner.during = async (role) => void (role === 'review' && (await s.pipe.pause(id, 'me')));
    await s.runUntilIdle(id);
    assert.deepEqual(roles(s), ['plan', 'build', 'review']);
    assert.equal((await s.store.get(id))!.state, 'reviewing');
    assert.equal((await s.pipe.holdFor(id))!.reason, 'paused');
    await s.runUntilIdle(id);
    assert.equal(s.runner.calls.length, 3, 'nothing starts while paused');
    s.runner.during = undefined;
    assert.equal((await s.pipe.resume(id, 'me')).ok, true);
    await s.runUntilIdle(id);
    assert.deepEqual(roles(s).slice(3, 4), ['challenge'], 'the saved review is used, not run again');
    assert.equal(await s.pipe.holdFor(id), null);
  });

  it('starts no agent once the task has cost its limit, and Resume allows as much again', async () => {
    const s = await setup();
    const id = await approved(s, { maxTaskCost: 0.015 });
    await s.runUntilIdle(id);
    assert.deepEqual(roles(s), ['plan', 'build']);
    const held = (await s.pipe.holdFor(id))!;
    assert.deepEqual([held.reason, held.spent, held.limit], ['cost limit', 0.02, 0.015]);
    await s.pipe.resume(id, 'me');
    await s.runUntilIdle(id);
    assert.deepEqual(roles(s), ['plan', 'build', 'review']);
    assert.equal((await s.store.get(id))!.state, 'pr_open');
    assert.equal(await s.pipe.holdFor(id), null);
  });

  it('pauses only a task an agent is working on', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '', workflow: wf() });
    await s.runUntilIdle(t.id);
    assert.equal((await s.pipe.pause(t.id, 'me')).ok, false);
  });

  it('stops the running agent at once on Cancel and starts no other', async () => {
    const s = await setup();
    const id = await approved(s);
    s.runner.during = async (role) => void (role === 'build' && (await s.pipe.cancel(id, 'me')));
    await s.runUntilIdle(id);
    assert.deepEqual(s.stopped, [id]);
    assert.deepEqual(roles(s), ['plan', 'build']);
    assert.equal((await s.store.get(id))!.state, 'cancelled');
  });
});

describe('ending a stuck task your way', () => {
  const ME = { email: 'me@example.com' };
  const wf = (overrides = {}) => resolveWorkflow({ preset: 'standard', overrides: { testFirst: 'off', ...overrides } });
  type S = Awaited<ReturnType<typeof setup>>;
  const found = (...list: [string, string][]) => fence({ summary: 'Problems.', findings: list.map(([severity, message]) => ({ severity, file: 'src/export.ts', message })) });
  const fixList = (s: S) => s.runner.calls.filter((c) => c.role === 'fix').at(-1)!.prompt.split('## Findings to fix')[1];
  async function run(s: S, fixRounds: number) {
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: '', workflow: wf({ fixRounds }) });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, ME);
    await s.runUntilIdle(t.id);
    return (await s.store.get(t.id))!;
  }

  it('gives automatic rounds the blocking findings only, and lists the others in the pull request', async () => {
    const s = await setup();
    s.runner.scripts.review = [found(['blocking', 'escape commas'], ['minor', 'rename it']), found(['minor', 'rename it'])];
    await run(s, 2);
    assert.match(fixList(s), /escape commas/);
    assert.doesNotMatch(fixList(s), /rename it/);
    assert.match(s.bodies.at(-1) ?? s.prs.at(-1)!.body, /rename it/);
  });

  it('fixes only the picked findings of a stuck task, in one round', async () => {
    const s = await setup();
    s.runner.scripts.review = [found(['blocking', 'escape commas'], ['blocking', 'quote the header']), found(['blocking', 'escape commas'])];
    const t = await run(s, 0);
    assert.equal(t.state, 'stuck');
    assert.equal((await s.pipe.asksFor(t)).fix, null);
    const pick = findingKey(t.findings.find((f) => f.message === 'quote the header')!);
    assert.equal((await s.pipe.askFix(t.id, ME, { keys: [pick] })).ok, true);
    await s.runUntilIdle(t.id);
    assert.match(fixList(s), /quote the header/);
    assert.doesNotMatch(fixList(s), /escape commas/);
    assert.deepEqual(s.runner.calls.filter((c) => c.role === 'fix').length, 1);
    assert.equal((await s.store.get(t.id))!.state, 'stuck', 'the other one still blocks, and no further round starts');
  });

  it('readies the pull request as it is on Accept, with no agent run', async () => {
    const s = await setup();
    s.runner.scripts.review = [found(['blocking', 'escape commas'])];
    const t = await run(s, 0);
    const before = s.runner.calls.length;
    assert.equal((await s.pipe.accept(t.id, ME)).ok, true);
    const cur = (await s.store.get(t.id))!;
    assert.deepEqual([cur.state, cur.stuckReason, s.runner.calls.length], ['pr_open', null, before]);
    assert.deepEqual(s.drafts.at(-1), [41, false]);
    assert.match(s.comments.at(-1)!.body, /escape commas/);
    assert.ok(await s.store.getCursor(acceptedKey('web', 41)));
  });

  it('opens the pull request on Accept when a stuck task has none yet', async () => {
    const s = await setup();
    s.runner.fixesNothing = true;
    s.runner.scripts.review = [found(['blocking', 'escape commas'])];
    const t = await run(s, 3);
    assert.deepEqual([t.state, t.prNumber], ['stuck', null]);
    assert.equal((await s.pipe.accept(t.id, ME)).ok, true);
    assert.deepEqual([(await s.store.get(t.id))!.state, s.prs.at(-1)!.draft], ['pr_open', false]);
  });

  it('allows one round with a hint unless you ask for more', async () => {
    for (const [rounds, fixes] of [[undefined, 1], [2, 2]] as const) {
      const s = await setup();
      s.runner.scripts.review = Array(4).fill(found(['blocking', 'escape commas']));
      const t = await run(s, 0);
      await s.pipe.hint(t.id, ME, 'use a csv library', rounds);
      await s.runUntilIdle(t.id);
      assert.equal(s.runner.calls.filter((c) => c.role === 'fix').length, fixes);
      assert.equal((await s.store.get(t.id))!.state, 'stuck');
    }
  });
});

describe('pipeline: the planner keeps its session', () => {
  const sara = { email: 'dev@example.com' };
  const start = async (opts: Parameters<typeof setup>[0] = {}) => {
    const s = await setup(opts);
    s.runner.name = 'claude-code';
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    const revise = async (notes: string) => {
      await s.pipe.revise(t.id, notes, sara);
      await s.runUntilIdle(t.id);
    };
    const plans = () => s.runner.calls.filter((c) => c.role === 'plan');
    const dir = path.join(s.home, 'workspaces', 'web', 'tasks', String(t.id), 'sessions');
    const record = async () => JSON.parse((await s.store.getCursor(`session:${t.id}:plan`))!);
    const edit = async (patch: object) => s.store.setCursor(`session:${t.id}:plan`, JSON.stringify({ ...(await record()), ...patch }));
    return { ...s, t, revise, plans, dir, record, edit };
  };

  it('sends your notes to the same session, without cloning again', async () => {
    const s = await start();
    await s.runUntilIdle(s.t.id);
    await s.revise('Do not add a library');
    const [first, second] = s.plans();
    assert.equal(first.session!.resume, false);
    assert.equal(second.session!.resume, true);
    assert.equal(second.session!.id, first.session!.id);
    assert.match(second.prompt, /^A reviewer asked for these changes[\s\S]*Do not add a library/);
    assert.doesNotMatch(second.prompt, /Users want CSV/, 'the task is already in the session');
    assert.equal(s.world.clones, 1);
  });

  const fresh: [string, (s: Awaited<ReturnType<typeof start>>) => Promise<unknown> | unknown][] = [
    ['main has moved', (s) => (s.world.main = 'new111')],
    ['the session is old', async (s) => s.edit({ at: Date.now() - 56 * 60_000 })],
    ['the model changed', async (s) => s.edit({ model: 'claude-other' })],
    ['the agent changed', async (s) => s.edit({ agent: 'codex' })],
    ['the effort changed', async (s) => s.edit({ effort: 'max' })],
    ['the session files are gone', (s) => fs.rmSync(s.dir, { recursive: true })],
  ];
  for (const [why, change] of fresh) {
    it(`starts a new run with the full prompt when ${why}`, async () => {
      const s = await start();
      await s.runUntilIdle(s.t.id);
      await change(s);
      await s.revise('Do not add a library');
      const [first, second] = s.plans();
      assert.equal(second.session!.resume, false);
      assert.notEqual(second.session!.id, first.session!.id);
      assert.match(second.prompt, /Users want CSV[\s\S]*Do not add a library/);
      assert.equal((await s.store.get(s.t.id))!.state, 'plan_review');
    });
  }

  it('falls back to a new run at once when the session cannot be continued, without using an attempt', async () => {
    const s = await start();
    await s.runUntilIdle(s.t.id);
    s.runner.scripts.plan = [{ ok: false, exitCode: 1, output: 'No conversation found', usage: null, timedOut: false, raw: '' }];
    await s.revise('Do not add a library');
    const [, resumed, again] = s.plans();
    assert.equal(resumed.session!.resume, true);
    assert.equal(again.session!.resume, false);
    assert.match(again.prompt, /Users want CSV/);
    const task = (await s.store.get(s.t.id))!;
    assert.deepEqual([task.state, task.attempts], ['plan_review', 0]);
  });

  it('continues a run that timed out', async () => {
    const s = await start();
    s.runner.scripts.plan = [{ ok: false, exitCode: 137, output: '', usage: null, timedOut: true, raw: '' }];
    await s.runUntilIdle(s.t.id);
    await s.runUntilIdle(s.t.id);
    const [first, second] = s.plans();
    assert.equal(second.session!.resume, true);
    assert.equal(second.session!.id, first.session!.id);
    assert.match(second.prompt, /stopped before it finished/);
    assert.equal((await s.store.get(s.t.id))!.state, 'plan_review');
  });

  it('starts over after an answer it could not read', async () => {
    const s = await start();
    s.runner.scripts.plan = ['no plan here'];
    await s.runUntilIdle(s.t.id);
    await s.runUntilIdle(s.t.id);
    assert.deepEqual(s.plans().map((c) => c.session!.resume), [false, false]);
  });

  it('keeps the session totals, so a continued run can be priced by itself', async () => {
    const s = await start();
    const run = (costUsd: number) => ({ ok: true, exitCode: 0, output: PLAN, usage: { costUsd: 0.1 }, sessionTotals: { costUsd }, timedOut: false, raw: '' });
    s.runner.scripts.plan = [run(0.29), run(0.39)];
    await s.runUntilIdle(s.t.id);
    await s.revise('Do not add a library');
    assert.deepEqual(s.plans()[1].session!.prior, { costUsd: 0.29 });
    assert.deepEqual((await s.record()).totals, { costUsd: 0.39 });
  });

  it('counts a failed run\'s cost once when the next run continues it', async () => {
    const s = await start();
    s.runner.scripts.plan = [{ ok: false, exitCode: 1, output: 'API error', usage: { costUsd: 0.4 }, sessionTotals: { costUsd: 0.4 }, timedOut: false, raw: '' }];
    await s.runUntilIdle(s.t.id);
    await s.runUntilIdle(s.t.id);
    assert.deepEqual(s.plans()[1].session!.prior, { costUsd: 0.4 });
  });

  it('deletes the session when the task is cancelled, or was ended elsewhere', async () => {
    const s = await start();
    await s.runUntilIdle(s.t.id);
    assert.ok(fs.existsSync(s.dir));
    await s.pipe.cancel(s.t.id);
    assert.equal(fs.existsSync(s.dir), false);
    fs.mkdirSync(path.join(s.dir, 'plan'), { recursive: true });
    await s.pipe.sweepSessions();
    assert.equal(fs.existsSync(s.dir), false);
  });

  it('keeps a session for the writing stages, and none for a lone reviewer', async () => {
    const s = await start();
    await s.runUntilIdle(s.t.id);
    await s.pipe.approve(s.t.id, sara);
    await s.runUntilIdle(s.t.id);
    const of = (role: string) => s.runner.calls.find((c) => c.role === role)!.session;
    assert.equal(of('build')!.resume, false);
    assert.equal(of('review')!.resume, false);
  });
});

describe('pipeline: the writing agents keep their sessions', () => {
  const sara = { email: 'dev@example.com' };
  const AGAIN = fence({ summary: 'Still one problem.', findings: [{ severity: 'blocking', file: 'src/other.ts', message: 'handle an empty list' }] });
  const run = async (name: string, script: (s: Awaited<ReturnType<typeof setup>>) => void) => {
    const s = await setup();
    s.runner.name = name;
    script(s);
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, sara);
    for (let i = 0; i < 4; i++) await s.runUntilIdle(t.id);
    return { ...s, t, of: (role: AgentRole) => s.runner.calls.filter((c) => c.role === role) };
  };

  for (const name of ['claude-code', 'codex', 'opencode']) {
    it(`a second fix round continues the first with only the new findings (${name})`, async () => {
      const s = await run(name, (x) => (x.runner.scripts.review = [BLOCKING, AGAIN, CLEAN]));
      const [first, second] = s.of('fix');
      assert.equal(first.session!.resume, false);
      assert.equal(second.session!.resume, true);
      assert.match(second.prompt, /^Another round of findings[\s\S]*handle an empty list/);
      assert.doesNotMatch(second.prompt, /Users want CSV/);
      assert.equal((await s.store.get(s.t.id))!.state, 'pr_open');
      assert.ok(s.of('review').every((c) => !c.session || !c.session.resume), 'each review round is read fresh');
    });
  }

  it('continues a fix session although the test run changed files in between', async () => {
    const s = await setup();
    s.runner.name = 'claude-code';
    s.runner.scripts.review = [BLOCKING, AGAIN, CLEAN];
    s.world.testsChangeFiles = true;
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, sara);
    for (let i = 0; i < 4; i++) await s.runUntilIdle(t.id);
    assert.deepEqual(s.runner.calls.filter((c) => c.role === 'fix').map((c) => c.session!.resume), [false, true]);
  });

  it('starts the fix agent fresh when something else changed the code', async () => {
    const s = await run('claude-code', (x) => {
      x.runner.scripts.review = [BLOCKING, AGAIN, CLEAN];
      let reviews = 0;
      x.runner.during = async (role) => void (role === 'review' && ++reviews === 2 && (x.runner.tree += 100));
    });
    assert.deepEqual(s.of('fix').map((c) => c.session!.resume), [false, false]);
    assert.match(s.of('fix')[1].prompt, /Users want CSV/);
  });

  it('tells a continued build what you said while it was stopped', async () => {
    const s = await setup();
    s.runner.name = 'claude-code';
    s.runner.scripts.build = [{ ok: false, exitCode: 137, output: '', usage: null, timedOut: true, raw: '' }];
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, sara);
    let noted = false;
    s.runner.during = async (role) => {
      if (role !== 'build' || noted) return;
      noted = true;
      await new Promise((r) => setTimeout(r, 5));
      await s.store.setCursor(`person_notes:${t.id}`, JSON.stringify([{ by: 'sara', at: new Date().toISOString(), text: 'use semicolons', kind: 'hint' }]));
    };
    for (let i = 0; i < 4; i++) await s.runUntilIdle(t.id);
    const second = s.runner.calls.filter((c) => c.role === 'build')[1];
    assert.equal(second.session!.resume, true);
    assert.match(second.prompt, /use semicolons/);
  });

  it('gives a continued fix session the plan steps and the limit on PR comments', () => {
    const text = fixFollowUp([{ severity: 'blocking', message: 'add a logo', author: 'sam' }], ['Add the export'], undefined, undefined, '');
    assert.match(text, /1\. Add the export/);
    assert.match(text, /outside this task/);
  });

  it('continues a build that timed out', async () => {
    const s = await run('claude-code', (x) => (x.runner.scripts.build = [{ ok: false, exitCode: 137, output: '', usage: null, timedOut: true, raw: '' }]));
    const [first, second] = s.of('build');
    assert.equal(second.session!.resume, true);
    assert.equal(second.session!.id, first.session!.id);
    assert.match(second.prompt, /stopped before it finished/);
  });
});

describe('pipeline: notes to a working agent', () => {
  const sara = { email: 'dev@example.com' };
  /** A task whose builder takes notes; `during` runs while it works. */
  const run = async (during: (s: Awaited<ReturnType<typeof setup>>, id: number) => Promise<void>, takes: boolean | 'closed' = true) => {
    const s = await setup();
    s.runner.name = 'claude-code';
    const sent: [string, boolean][] = [];
    let done = false;
    s.runner.takes = takes ? { send: (text, stop) => takes !== 'closed' && !done && (sent.push([text, stop]), true) } : null;
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CSV export', body: 'Users want CSV' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, sara);
    let noted = false;
    s.runner.during = async (role) => {
      if (role !== 'build' || noted) return;
      noted = true;
      await during(s, t.id);
    };
    for (let i = 0; i < 4; i++) await s.runUntilIdle(t.id);
    done = true;
    const events = (await s.ledger.events({ project: 'web', limit: 100 })).map((e) => e.type);
    return { ...s, t, sent, events };
  };

  it('passes a note and a stop to the builder while it works, and the reviewer judges against them', async () => {
    const answers: unknown[] = [];
    const s = await run(async (x, id) => {
      answers.push(await x.pipe.note(id, sara, 'use semicolons'), await x.pipe.note(id, sara, 'leave the schema', true));
    });
    assert.deepEqual(answers.map((a) => (a as { ok: boolean; heard: string }).heard), ['now', 'now']);
    assert.deepEqual(s.sent, [['use semicolons', false], ['leave the schema', true]]);
    assert.match(s.runner.calls.find((c) => c.role === 'review')!.prompt, /use semicolons[\s\S]*leave the schema/);
    assert.equal(s.events.filter((e) => e === 'task.note_delivered').length, 2);
    assert.ok(!s.events.includes('task.note_missed'));
  });

  it('keeps a note for the next agent when the working one takes none', async () => {
    const s = await run(async (x, id) => void (await x.pipe.note(id, sara, 'use semicolons')), false);
    assert.ok(s.events.includes('task.note_missed'));
    assert.match(s.runner.calls.find((c) => c.role === 'review')!.prompt, /use semicolons/);
  });

  it('keeps both of two notes sent at once', async () => {
    const s = await run(async (x, id) => void (await Promise.all([x.pipe.note(id, sara, 'one'), x.pipe.note(id, sara, 'two')])));
    assert.deepEqual(s.sent.map(([text]) => text).sort(), ['one', 'two']);
  });

  it('says the next agent gets it when the working one has already answered', async () => {
    let heard = '';
    await run(async (x, id) => {
      x.runner.takes = null;
      const r = await x.pipe.note(id, sara, 'too late');
      heard = r.ok ? r.heard : '';
    }, 'closed');
    assert.equal(heard, 'next');
  });

  it('takes no note for a task that is not being written', async () => {
    const s = await setup();
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'x', body: 'y' });
    await s.runUntilIdle(t.id);
    const r = await s.pipe.note(t.id, sara, 'hello');
    assert.deepEqual([r.ok, !r.ok && r.status], [false, 409]);
  });
});

describe('task pipeline: manual steps', () => {
  const WF = '.github/workflows/ci.yml';
  const PLANNED = `### What will change\nAdd CSV export.\n## Steps\n1. Add CSV export\n\n${fence({
    files: ['src/export.ts'], steps: ['Add CSV export'],
    manual_steps: [{ step: 'Add the CI workflow.', files: [WF] }, 'Add the DEPLOY_KEY secret.'],
  })}`;

  async function opened() {
    const s = await setup();
    s.runner.scripts.plan = [PLANNED];
    s.runner.during = async (role) => {
      if (role !== 'fix') return;
      const file = path.join(projectWorkspace({ home: s.home, deployment: 'individual', projects: [] }, 'web'), 'tasks', '1', 'repo', WF);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `name: CI # ${s.runner.calls.filter((c) => c.role === 'fix').length}\n`);
      s.setDiff([WF, 'src/other.ts']);
    };
    const t = await s.store.create({ project: 'web', source: 'dashboard', title: 'Add CI', body: '' });
    await s.runUntilIdle(t.id);
    await s.pipe.approve(t.id, { email: 'sara@example.com' }, (await s.store.get(t.id))!.planHash!);
    await s.runUntilIdle(t.id);
    // The fake workspace's reset leaves files behind; a real one removes what was not pushed.
    fs.rmSync(path.join(projectWorkspace({ home: s.home, deployment: 'individual', projects: [] }, 'web'), 'tasks', '1', 'repo', '.github'), { recursive: true, force: true });
    return { s, id: t.id };
  }

  it('after the PR opens, Masna prepares the file step and waits without pushing it', async () => {
    const { s, id } = await opened();
    assert.equal((await s.store.get(id))!.state, 'pr_open');
    assert.equal(s.pushes.length, 1, 'only the change itself was pushed');
    const [ci, secret] = await s.pipe.manualSteps(id);
    assert.equal(ci.status, 'prepared');
    assert.deepEqual(ci.contents, { [WF]: 'name: CI # 1\n' }, 'only the files of the step');
    assert.equal(secret.status, 'yours');
  });

  it('approving pushes what was prepared, once, and only the version you saw', async () => {
    const { s, id } = await opened();
    const [ci] = await s.pipe.manualSteps(id);
    assert.equal((await s.pipe.manualStep(id, 0, 'approve', { email: 'sara@example.com' }, { hash: 'stale' })).ok, false);
    assert.equal(s.pushes.length, 1);
    assert.equal((await s.pipe.manualStep(id, 0, 'approve', { email: 'sara@example.com' }, { hash: ci.hash })).ok, true);
    assert.equal(s.pushes.length, 2);
    assert.equal((await s.pipe.manualSteps(id))[0].status, 'done');
    assert.equal((await s.pipe.manualStep(id, 0, 'approve', { email: 'sara@example.com' }, { hash: ci.hash })).ok, false);
    assert.equal(s.pushes.length, 2);
  });

  it('asking for changes prepares it again with your note', async () => {
    const { s, id } = await opened();
    assert.equal((await s.pipe.manualStep(id, 0, 'redo', { email: 'sara@example.com' }, { note: 'Run lint too' })).ok, true);
    await s.runUntilIdle(id);
    assert.match(s.runner.calls.filter((c) => c.role === 'fix').at(-1)!.prompt, /Run lint too/);
    assert.deepEqual((await s.pipe.manualSteps(id))[0].contents, { [WF]: 'name: CI # 2\n' });
    assert.equal(s.pushes.length, 1);
  });

  it('a pushed step can be asked for again when CI failing on it left the task stuck', async () => {
    const { s, id } = await opened();
    const who = { email: 'sara@example.com' };
    await s.pipe.manualStep(id, 0, 'approve', who, { hash: (await s.pipe.manualSteps(id))[0].hash });
    await s.store.transition(id, ['pr_open'], 'stuck', { stuckReason: 'ci not fixed', resumeState: 'fixing' }, { type: 'task.stuck', payload: {} });
    assert.equal((await s.pipe.manualStep(id, 0, 'redo', who, { note: 'The version does not exist' })).ok, true);
    await s.runUntilIdle(id);
    assert.equal((await s.store.get(id))!.stuckReason, null);
    assert.equal((await s.pipe.manualSteps(id))[0].status, 'prepared');
  });

  it('a step you did yourself is marked done without a push', async () => {
    const { s, id } = await opened();
    assert.equal((await s.pipe.manualStep(id, 1, 'done', { email: 'sara@example.com' })).ok, true);
    assert.equal((await s.pipe.manualSteps(id))[1].status, 'done');
    assert.equal(s.pushes.length, 1);
  });
});
