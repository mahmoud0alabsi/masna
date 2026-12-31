// The factory service: a durable job queue worked by a small pool, fed by
// GitHub webhooks and/or a poller. Same code for individual and team
// deployments; only the database and the front door differ.

import fs from 'node:fs';
import { acceptedKey } from './tasks/holds.ts';
import { stepsPending } from './tasks/manual-steps.ts';
import { BOARD_CHECK_MS, boardWaitMs } from './board/pace.ts';
import type { PullResult } from './board/sync.ts';
import { githubAccess } from './hosts/identity.ts';
import type { CheckState } from './api/types.ts';
import type { ActivityEntry, PollStatus } from './types.ts';
import path from 'node:path';
import { containerLimits, realExec } from './agents/runner.ts';
import { classifierFromEnv, type Classifier } from './classifiers/llm.ts';
import { enforceEnvMissing, enforceSettings, GATE_CHECK, prScope, pricesOf, workerSettings, yourLogin, loadConfig, baseBranchOf, type FactoryConfig, type ProjectConfig, type WorkerSettings } from './config.ts';
import { Workspace } from './git/workspace.ts';
import { RevertStore } from './revert/store.ts';
import { RevertWatcher } from './revert/watcher.ts';
import { Enforcer } from './enforce/enforcer.ts';
import { EnforceState } from './enforce/state.ts';
import { afterMerge, deleteNow, restore, type BranchResult } from './enforce/branch-cleanup.ts';
import { enforceClientFor, type EnforceClient } from './hosts/github-enforce.ts';
import { readRules } from './rules.ts';
import { readMemory } from './memory.ts';
import { KeptReads, Late } from './kept.ts';
import { gateSpend, loadPolicy, runGate, type GateDecision, type LoadedPolicy } from './gate.ts';
import { SpendStore } from './cost/spend.ts';
import { GitHubHost } from './hosts/github.ts';
import type { FailingCheck, GitHost, PullRequestSummary } from './hosts/host.ts';
import type { Job, Ledger, Outcome } from './ledger.ts';
import { MEMORY_BRANCH, MEMORY_FILE, POLICY_BRANCH, POLICY_EDIT_BRANCH, RULES_EDIT_BRANCH, RULES_FILE, configFile } from './names.ts';
import { BUILTIN_CONTENT_TRIPWIRES, BUILTIN_TRIPWIRES, type Policy } from './policy.ts';
import { syncOne } from './outcomes.ts';
import { GitHubReporter, reportDecision } from './reporter.ts';
import { AUTOMATIC_STATES } from './tasks/types.ts';
import { createTaskSystem, type TaskSystem } from './tasks/wiring.ts';

export interface ServiceDeps {
  /** Builds the read-only host for a project (overridable in tests). */
  hostFor?: (p: ProjectConfig) => GitHost;
  /** Builds the write-capable reporter for a project, or null if no write token. */
  reporterFor?: (p: ProjectConfig) => Pick<GitHubReporter, 'upsertComment' | 'createCheckRun'> | null;
  classifier?: (model?: string) => Classifier | null;
  log?: (msg: string) => void;
  dashboardUrl?: string;
  /** Phase 2 task system; built automatically when any project has pipeline on. */
  tasks?: TaskSystem | null;
  /** Phase 3: the write client for enforce mode (overridable in tests). */
  enforceClientFor?: (p: ProjectConfig) => EnforceClient;
  /** Phase 4c: makes and pushes revert branches (overridable in tests). */
  revertWorkspace?: Pick<Workspace, 'revert'>;
  /** Environment the enforce credentials are read from (defaults to process.env). */
  env?: Record<string, string | undefined>;
}

/** Re-post a pending check before GitHub would mark it stale (14 days); the enforcer re-posts after 7. */
const CHECK_REFRESH_POLL_MS = 6 * 24 * 3600_000;

export type { ActivityEntry, PollStatus } from './types.ts';

/** How long, and how often, a PR the factory merged alone is watched for reverts and late objections. */
/** A board checked this recently is not checked again just because someone came back to the app. */
const BOARD_FRESH_MS = 5_000;
/** How long a board that could not be read is left alone. */
const BOARD_RETRY_MS = 60_000;

interface BoardState {
  /** When it was last checked, and when it is due again. */
  at: number;
  next: number;
  running?: Promise<PullResult>;
  /** The last failure that was logged, so the same one is not logged every time. */
  error?: string;
}

const AUTO_MERGED_WATCH_MS = 7 * 24 * 3600_000;
const AUTO_MERGED_WATCH_EVERY_MS = 15 * 60_000;
/** When CI is still running, check again after this long (webhooks usually arrive first). */
export const PENDING_RECHECK_MS = 2 * 60_000;
/** How often the checks of a PR that waits for CI are read, so it is judged as soon as they finish. */
export const CI_WATCH_MS = 20_000;

export class FactoryService {
  readonly cfg: FactoryConfig;
  readonly ledger: Ledger;
  private deps: Required<Omit<ServiceDeps, 'dashboardUrl' | 'tasks' | 'enforceClientFor' | 'revertWorkspace' | 'env'>> & { dashboardUrl?: string };
  private env: Record<string, string | undefined>;
  /** Phase 4c: the post-merge watch; null when enforce is not set up. */
  readonly reverts: (RevertWatcher & { store: RevertStore }) | null;
  /** Phase 3: null when no project uses enforce mode or enforce settings. */
  readonly enforce: { state: EnforceState; enforcer: Enforcer } | null;
  /** Per-PR branch choices and what happened to each branch after its merge (every project, any mode). */
  readonly branchState: EnforceState;
  /** Phase 2: null until a project has the pipeline turned on. */
  tasks: TaskSystem | null;
  private timers: NodeJS.Timeout[] = [];
  private running = 0;
  private lastWatch = new Map<string, number>();
  /** Jobs running now, by id, with when each started and its lane (for the Queue page). */
  readonly active = new Map<number, { job: Job; startedAt: string; lane: 'jobs' | 'agents' }>();
  private lanes = { jobs: 0, agents: 0 };
  private workerCfg: WorkerSettings;
  private stopped = false;
  readonly activity: ActivityEntry[] = [];
  lastPoll: string | null = null;
  /** Result of the latest poll per project, so the dashboard can show a failure instead of a stale "ok". */
  readonly pollStatus = new Map<string, PollStatus>();
  /** How often GitHub is polled, in seconds; 0 when polling is off. */
  pollSeconds = 0;
  /** What the dashboard reads from GitHub. */
  readonly kept: KeptReads;

  constructor(cfg: FactoryConfig, ledger: Ledger, deps: ServiceDeps = {}) {
    this.cfg = cfg;
    this.configSeen = readConfigText(cfg.home);
    this.workerCfg = workerSettings(cfg);
    containerLimits.cpus = this.workerCfg.containerCpus;
    containerLimits.memoryGb = this.workerCfg.containerMemoryGb;
    this.ledger = ledger;
    this.kept = new KeptReads(ledger.db);
    this.deps = {
      hostFor: deps.hostFor ?? defaultHost,
      reporterFor: deps.reporterFor ?? defaultReporter,
      classifier: deps.classifier ?? classifierFromEnv,
      log: deps.log ?? ((m) => console.log(m)),
      dashboardUrl: deps.dashboardUrl,
    };
    this.tasks =
      deps.tasks !== undefined
        ? deps.tasks
        : cfg.projects.some((p) => p.pipeline)
          ? createTaskSystem(cfg, ledger, { hostFor: this.deps.hostFor, log: this.deps.log })
          : null;
    this.env = deps.env ?? process.env;
    const enforceUsed = Boolean(deps.enforceClientFor) || cfg.projects.some((p) => p.mode === 'enforce' || p.enforce);
    if (enforceUsed) {
      const state = new EnforceState(ledger);
      const clientFor = deps.enforceClientFor ?? ((p: ProjectConfig) => enforceClientFor(p, this.env));
      const store = new RevertStore(ledger.db);
      const watcher = new RevertWatcher({
        store,
        ledger,
        state,
        cfg,
        clientFor,
        workspace: deps.revertWorkspace ?? new Workspace(realExec),
        tellTask: (p, pr, text) => this.tellTask(p, pr, text),
        enqueueGate: async (p, pr) => void (await ledger.enqueue(p.id, pr, 'gate', 'revert: judge the revert')),
        log: this.deps.log,
      });
      this.reverts = Object.assign(watcher, { store });
      const verifiedRevert = (p: ProjectConfig, pr: number, head: string, branch: string) => watcher.verifiedRevert(p, pr, head, branch);
      const heldRevert = (p: ProjectConfig, pr: number, head: string, branch: string) => watcher.heldRevert(p, pr, head, branch);
      const acceptedOpen = async (p: ProjectConfig, pr: number) => Boolean(await state.cursor(acceptedKey(p.id, pr))) || this.stepsOwed(p, pr);
      this.enforce = { state, enforcer: new Enforcer({ ledger, state, clientFor, log: this.deps.log, dashboardUrl: deps.dashboardUrl, verifiedRevert, heldRevert, acceptedOpen }) };
    } else {
      this.enforce = null;
      this.reverts = null;
    }
    this.branchState = this.enforce?.state ?? new EnforceState(ledger, this.env);
    this.enforceClient = deps.enforceClientFor ?? ((p: ProjectConfig) => enforceClientFor(p));
    this.enforceEverywhere = Boolean(deps.enforceClientFor);
  }

  private configSeen: string | null;
  private configProblem: string | null = null;

  /**
   * Takes in a masna.yml changed by hand or by the `masna` command while Masna runs. Every save writes
   * the whole file from memory, so this runs before each one too, or the change would be overwritten.
   * Projects are changed in place: the pipeline and enforcer hold them. Returns why the file could not
   * be read, or null: until it can, the old settings stay.
   */
  reloadConfig(): string | null {
    const text = readConfigText(this.cfg.home);
    if (text === null || text === this.configSeen) return text === null ? null : this.configProblem;
    this.configSeen = text;
    let next: FactoryConfig;
    try {
      next = loadConfig(this.cfg.home);
    } catch (e) {
      this.configProblem = `masna.yml cannot be read: ${(e as Error).message.slice(0, 300)}`;
      this.deps.log(`${this.configProblem}. Masna keeps the settings it had.`);
      return this.configProblem;
    }
    this.configProblem = null;
    // The database is already open for this kind of deployment.
    const { projects, deployment: _, workers, ...rest } = next;
    const live = this.cfg.projects;
    const merged = projects.map((p) => {
      const had = live.find((x) => x.id === p.id);
      return had ? replaceIn(had, p) : p;
    });
    live.splice(0, live.length, ...merged);
    for (const k of ['prices', 'githubApp', 'agentUpdates', 'githubLogin'] as const) if (!(k in rest)) delete this.cfg[k];
    Object.assign(this.cfg, rest);
    if (workers) this.cfg.workers = workers;
    else delete this.cfg.workers;
    const w = workerSettings(this.cfg);
    if (JSON.stringify(w) !== JSON.stringify(this.workerCfg)) this.setWorkers(w);
    if (live.some((p) => p.pipeline)) this.startTasks();
    if (!this.enforce && live.some((p) => p.mode === 'enforce' || p.enforce)) this.deps.log('Restart Masna for enforce mode to start.');
    return null;
  }

  /** The first project turned the pipeline on while Masna runs: tasks work from now on, without a restart. */
  startTasks(): void {
    this.tasks ??= createTaskSystem(this.cfg, this.ledger, { hostFor: this.deps.hostFor, log: this.deps.log });
  }

  private enforceClient: (p: ProjectConfig) => EnforceClient;

  /** The read client for a project (the dashboard uses it for enforce views). */
  hostOf(p: ProjectConfig): GitHost {
    return this.deps.hostFor(p);
  }
  /** A client given in deps (tests) applies to every project, including ones without enforce settings. */
  private enforceEverywhere = false;

  project(id: string): ProjectConfig | undefined {
    return this.cfg.projects.find((p) => p.id === id);
  }

  private note(project: string, pr: number, message: string): void {
    this.activity.unshift({ ts: new Date().toISOString(), project, pr, message });
    this.activity.length = Math.min(this.activity.length, 200);
    this.deps.log(pr ? `[${project} #${pr}] ${message}` : `[${project}] ${message}`);
  }

  /** A task's job holds the task's id, not a pull request: the note names its number and links its PR, if any. */
  private async noteFailedJob(job: Job, error: string): Promise<void> {
    const forTask = job.kind === 'task' || job.kind === 'learn';
    const task = forTask ? await this.tasks?.store.get(job.prNumber).catch(() => null) : null;
    const message = `job ${job.kind} failed (attempt ${job.attempts}): ${error}`;
    this.note(job.project, forTask ? (task?.prNumber ?? 0) : job.prNumber, task ? `task ${task.num}: ${message}` : message);
  }

  /** Judges one PR now, records it, and posts advisory output if enabled. */
  /**
   * Whether this PR is the factory's to work on: in an individual factory only yours (github_login)
   * and the factory's own (its bot, or a PR a factory task opened). Unknown login: everything.
   */
  async ownsPr(project: ProjectConfig, author: string, pr: number): Promise<boolean> {
    if (prScope(this.cfg, project) === 'all') return true;
    const me = yourLogin(this.cfg, project);
    if (!me) return true;
    const a = author.toLowerCase();
    if (a === me.toLowerCase()) return true;
    const slug = this.cfg.githubApp?.slug;
    if (slug && a === `${slug.toLowerCase()}[bot]`) return true;
    return Boolean(this.tasks && (await this.tasks.store.list(project.id)).some((t) => t.prNumber === pr));
  }

  /** PRs left to people, by project#pr, with the head last seen (so the poller does not queue them again). */
  private notMine = new Map<string, string>();

  isNotMine(project: string, pr: number, headSha?: string): boolean {
    const seen = this.notMine.get(`${project}#${pr}`);
    return seen !== undefined && (headSha === undefined || seen === headSha);
  }

  async judge(project: ProjectConfig, pr: number): Promise<GateDecision | null> {
    const host = this.deps.hostFor(project);
    const loaded = await loadPolicy(project, host);
    if (prScope(this.cfg, project) === 'mine') {
      const facts = await host.getPullRequest(pr);
      if (!(await this.ownsPr(project, facts.author, pr))) return this.leaveToPeople(project, host, loaded, pr, facts);
    }
    const classifier = loaded.policy.llm.enabled ? this.deps.classifier(loaded.policy.llm.model) : null;
    const d = await runGate({ project, host, prNumber: pr, loaded, classifier });
    // The risk check was paid for even when this head was already decided.
    const spent = gateSpend(d);
    if (spent) await new SpendStore(this.ledger.db).tryRecord(spent, pricesOf(this.cfg), this.deps.log);
    const recorded = await this.ledger.recordDecision(d);
    // The dashboard must not show checks older than the ones this decision was made on.
    if (recorded) await this.kept.forget(`checks:${project.repo}:${d.headSha}`);
    this.note(project.id, pr, `${recorded ? 'judged' : 'unchanged'}: ${d.verdict} (${d.finalTier}) @ ${d.headSha.slice(0, 8)}`);

    if (project.mode === 'advisory') {
      const reporter = this.deps.reporterFor(project);
      if (!reporter) this.note(project.id, pr, `advisory skipped: no GitHub App and ${project.writeTokenEnv ?? 'write_token_env'} not set`);
      else {
        const r = await reportDecision({ project, decision: d, ledger: this.ledger, reporter, dashboardUrl: this.deps.dashboardUrl });
        if (r === 'posted') this.note(project.id, pr, `advisory ${project.advisoryChannel} posted`);
      }
    }
    if (this.enforce && (project.mode === 'enforce' || project.enforce || this.enforceEverywhere)) await this.enforceDecision(project, host, loaded.policy, d);
    if (d.verdict === 'pending') await this.ledger.enqueue(project.id, pr, 'gate', 'recheck: CI pending', PENDING_RECHECK_MS);
    // Review only: your own PR also gets the agent review, as a comment. Trouble here never stops the gate.
    // The PR that adds the policy file is a person's to read and merge: no agent reviews it or fixes its CI.
    const policyPr = d.facts.headRef === POLICY_BRANCH && d.facts.files.every((f) => f.path === project.policyPath);
    const memoryPr = d.facts.headRef === MEMORY_BRANCH && d.facts.files.every((f) => f.path === MEMORY_FILE);
    // The Rules page's, the same: one of its two branches, changing only that branch's file.
    const rulesPagePr = [[POLICY_EDIT_BRANCH, project.policyPath], [RULES_EDIT_BRANCH, RULES_FILE]].some(([branch, path]) => d.facts.headRef === branch && d.facts.files.every((f) => f.path === path));
    if (this.tasks && !policyPr && !memoryPr && !rulesPagePr) {
      try {
        const f = d.facts;
        const t = await this.tasks.pipeline.reviewOwnPr(project, { number: pr, headSha: d.headSha, title: f.title, url: f.url, isDraft: f.isDraft });
        if (t) this.note(project.id, pr, `agent review queued (task ${t.num})`);
      } catch (e) {
        this.note(project.id, pr, `agent review not queued: ${(e as Error).message}`);
      }
      // Failing CI on the factory's own PR (or on yours, with fix_own_pr_ci) goes to a fix (ci_fix_rounds).
      try {
        const f = d.facts;
        const t = await this.tasks.pipeline.onCi(project, { number: pr, headSha: d.headSha, author: f.author, headRef: f.headRef, headRepo: f.headRepo, title: f.title, url: f.url }, f.checks);
        if (t) this.note(project.id, pr, t.state === 'fixing' ? `CI failed: task ${t.num} is fixing it` : `CI: task ${t.num} is ${t.state.replace('_', ' ')}`);
      } catch (e) {
        this.note(project.id, pr, `CI fix not started: ${(e as Error).message}`);
      }
    }
    return d;
  }

  /**
   * Someone else's PR: nothing is recorded, nothing is posted, no AI is asked. In enforce mode the
   * required check still has to say something, so it says a person decides (never a merge).
   */
  private async leaveToPeople(project: ProjectConfig, host: GitHost, loaded: Awaited<ReturnType<typeof loadPolicy>>, pr: number, facts: { author: string; headSha: string }): Promise<GateDecision | null> {
    const reason = `opened by ${facts.author}: Masna works only on your PRs and its own, so a person decides`;
    this.notMine.set(`${project.id}#${pr}`, facts.headSha);
    this.note(project.id, pr, `left to people: ${reason}`);
    if (!this.enforce || project.mode !== 'enforce') return null;
    const d = await runGate({ project, host, prNumber: pr, loaded, classifier: null });
    const left: GateDecision = { ...d, finalTier: 'high', verdict: 'needs_human', reasons: [reason], llm: undefined };
    await this.enforceDecision(project, host, loaded.policy, left);
    return left;
  }

  /**
   * Phase 3: posts the required check and acts on it. A project that left enforce keeps getting an
   * approval-only check while its branch rules still require it, so PRs are not stuck.
   */
  private async enforceDecision(project: ProjectConfig, host: GitHost, policy: Policy, d: GateDecision): Promise<void> {
    const { enforcer } = this.enforce!;
    try {
      const defaultBranch = await baseBranchOf(project, host);
      if (project.mode !== 'enforce') {
        const { rules } = await enforcer.rules(project, defaultBranch);
        if (!rules.requiredChecks.some((c) => c.context === GATE_CHECK)) return;
      }
      const r = await enforcer.act(project, d, { policy, defaultBranch });
      this.note(project.id, d.prNumber, `check ${r.state}: ${r.title}`);
      if (r.state === 'pending' && r.title.startsWith('waiting for CI')) await this.ledger.enqueue(project.id, d.prNumber, 'gate', 'recheck: listed CI pending', PENDING_RECHECK_MS);
    } catch (e) {
      if (project.mode === 'enforce') throw e;
      this.note(project.id, d.prNumber, `approval-only check skipped: ${(e as Error).message}`);
    }
  }

  /**
   * Phase 4c: whether merges of this project are watched. Reading checks and pushing a revert need the
   * project's enforce identity, so a project without its credentials set is not watched.
   */
  private watchable(p: ProjectConfig): boolean {
    if (!this.reverts || enforceSettings(p).revert === 'off') return false;
    if (this.enforceEverywhere) return true;
    return Boolean(p.mode === 'enforce' || p.enforce) && enforceEnvMissing(p, this.env).length === 0;
  }

  /** Posts a note on the Linear issue or board card of the factory task that opened this PR, if any. Never throws. */
  private async tellTask(p: ProjectConfig, pr: number, text: string): Promise<void> {
    try {
      const task = this.tasks ? (await this.tasks.store.list(p.id)).find((t) => t.prNumber === pr) : undefined;
      if (!task?.linearId) return;
      await this.tasks!.trackerFor(p)?.push(task, { comment: text });
    } catch (e) {
      this.note(p.id, pr, `Task note failed: ${(e as Error).message}`);
    }
  }

  /** Phase 3: sends a tier back to needing a person when a PR the factory merged alone is reverted or objected to. */
  /**
   * A PR the factory merged alone is re-read for reverts and late objections for a week after the
   * merge, every 15 minutes: not on every poll for ever.
   */
  private dueForWatch(project: string, pr: number, mergedAt: string | undefined, now = Date.now()): boolean {
    if (mergedAt && now - Date.parse(mergedAt) > AUTO_MERGED_WATCH_MS) return false;
    const key = `${project}#${pr}`;
    const last = this.lastWatch.get(key);
    if (last !== undefined && now - last < AUTO_MERGED_WATCH_EVERY_MS) return false;
    this.lastWatch.set(key, now);
    return true;
  }

  private async watchAutoMerged(project: ProjectConfig, host: GitHost, o: Outcome): Promise<void> {
    const st = this.enforce?.state;
    if (!st || o.state !== 'merged' || !(await st.autoMerged(project.id)).has(o.prNumber)) return;
    let why: string | null = o.reverted ? `PR #${o.prNumber} was reverted${o.revertPr ? ` by #${o.revertPr}` : ''}` : null;
    if (!why && o.mergedAt) {
      // Only people who could have blocked it count: write access, not a bot.
      const client = this.enforceClient(project);
      let late: { user: string } | undefined;
      for (const r of await host.getReviews(o.prNumber)) {
        if (r.state !== 'CHANGES_REQUESTED' || r.submittedAt <= o.mergedAt || /\[bot\]$/i.test(r.user)) continue;
        if (await client.canWrite(r.user)) {
          late = r;
          break;
        }
      }
      if (late) why = `${late.user} requested changes on PR #${o.prNumber} after it was merged`;
    }
    if (!why) return;
    const tier = (await this.ledger.decisionHistory(project.id, o.prNumber)).at(-1)?.finalTier;
    if (!tier || !(await st.dropBack(project.id, tier, why, o.prNumber))) return;
    this.note(project.id, o.prNumber, `drop-back: ${tier} tier needs a person again (${why})`);
    try {
      await this.enforceClient(project).comment(
        o.prNumber,
        `Masna merged this PR without a person (${tier} risk, tier switched on). ${why}, so the ${tier} tier of ${project.id} needs a person again. ` +
          `A person can switch it back on once it graduates again: \`masna enforce ${project.id} --auto ${tier}\`.`,
      );
    } catch (e) {
      this.note(project.id, o.prNumber, `drop-back comment failed: ${(e as Error).message}`);
    }
  }

  async runJob(job: Job): Promise<void> {
    const project = this.project(job.project);
    if (!project) throw new Error(`project ${job.project} is no longer configured`);
    if (job.kind === 'gate') await this.judge(project, job.prNumber);
    else if (job.kind === 'task') {
      if (!this.tasks) throw new Error('the task pipeline is not enabled');
      await this.tasks.pipeline.advance(job.prNumber);
    } else if (job.kind === 'learn') {
      await this.tasks?.pipeline.learn(job.prNumber);
    } else if (job.kind === 'linear' || job.kind === 'board') {
      const name = job.kind === 'linear' ? 'Linear' : 'GitHub board';
      const sync = this.tasks?.trackerFor(project);
      if (!sync) throw new Error(`${name} is not configured for ${project.id} (or its key's env var is not set)`);
      if (job.kind === 'board') await this.checkBoard(project);
      else await this.took(project, name, job.kind, await sync.pull());
    } else if (job.kind === 'revert') {
      if (!this.reverts) throw new Error('enforce mode is not set up');
      // Credentials or enforce settings removed since the watch started: end it without acting.
      if (!this.watchable(project)) {
        const w = await this.reverts.store.get(project.id, job.prNumber);
        if (w && !['clean', 'reverted', 'reported', 'skipped', 'unconfirmed'].includes(w.status)) await this.reverts.stop(w, 'the project is no longer watched (enforce credentials or settings removed)');
        return;
      }
      const defaultBranch = await baseBranchOf(project, this.deps.hostFor(project));
      const next = await this.reverts.step(project, job.prNumber, defaultBranch);
      if (next !== null) await this.ledger.enqueue(project.id, job.prNumber, 'revert', job.reason, next);
    } else if (job.kind === 'enforce') {
      if (!this.enforce) throw new Error('enforce mode is not set up');
      const host = this.deps.hostFor(project);
      if (job.reason.startsWith('group:')) {
        const sha = job.reason.slice('group:'.length);
        const defaultBranch = await baseBranchOf(project, host);
        const entries = await this.enforceClient(project).queueEntries(defaultBranch);
        const i = entries.findIndex((e) => e.groupSha === sha);
        // Never judge a group by one PR: if GitHub's queue listing lags the webhook, fail and retry.
        if (i < 0) throw new Error(`merge group ${sha.slice(0, 8)} is not in the merge queue (yet); will retry`);
        const r = await this.enforce.enforcer.group(project, sha, entries.slice(0, i + 1), defaultBranch);
        if (r.state === 'pending') await this.ledger.enqueue(project.id, job.prNumber, 'enforce', job.reason, PENDING_RECHECK_MS);
        else await this.enforce.state.setCursor(`enforce:group:${project.id}:${sha}`, r.state);
        this.note(project.id, job.prNumber, `merge group ${sha.slice(0, 8)}: ${r.state}`);
      } else {
        const touched = await this.enforce.enforcer.sweep(project);
        if (touched.length) this.note(project.id, 0, `kill switch: disarmed ${touched.map((n) => `#${n}`).join(', ')}`);
        for (const pr of await host.listPullRequests('open', 100)) await this.ledger.enqueue(project.id, pr.number, 'gate', 'enforce: re-post after a change');
      }
    } else {
      const host = this.deps.hostFor(project);
      const facts = await host.getPullRequest(job.prNumber);
      const merged = await host.listPullRequests('merged', 100);
      const o = await syncOne(project.id, host, this.ledger, { number: job.prNumber, title: facts.title }, merged);
      await this.watchAutoMerged(project, host, o);
      if (o.state === 'merged') await this.tasks?.pipeline.merged(project.id, job.prNumber);
      if (o.state === 'merged' && this.watchable(project)) {
        const defaultBranch = await baseBranchOf(project, host);
        if (facts.baseRef === defaultBranch && (await this.reverts!.start(project, job.prNumber, defaultBranch))) {
          await this.ledger.enqueue(project.id, job.prNumber, 'revert', 'revert: started');
          this.note(project.id, job.prNumber, 'post-merge watch started');
        }
      }
      if (o.state === 'merged') await this.afterMergeBranch(project, host, job.prNumber, facts);
      this.note(project.id, job.prNumber, `outcome: ${o.state}${o.changesRequested ? `, ${o.changesRequested} change request(s)` : ''}${o.reverted ? ', reverted' : ''}`);
    }
  }

  /** After a merge: deletes the PR's branch when its own choice or the project says so (enforce/branch-cleanup.ts). */
  private async afterMergeBranch(project: ProjectConfig, host: GitHost, pr: number, facts: { author: string; headRef?: string }): Promise<void> {
    // Only PRs the factory works on: yours and its own.
    if (!(await this.ownsPr(project, facts.author, pr))) return;
    try {
      const killed = (await this.branchState.killed(project.id)).on;
      const deps = { client: () => this.enforceClient(project), state: this.branchState, ledger: this.ledger };
      const r = await afterMerge(deps, project, pr, { killed, defaultBranch: await baseBranchOf(project, host), head: facts.headRef });
      if (r) this.note(project.id, pr, branchNote(r));
    } catch (e) {
      this.note(project.id, pr, `could not clean up the branch: ${(e as Error).message}`);
    }
  }

  /** The repository's own auto-delete setting, for the settings page; null when it cannot be read. */
  async repoDeletesBranches(project: ProjectConfig, waitMs = this.readTimeoutMs, late?: () => void): Promise<boolean | null> {
    const r = await this.kept.get(`autodelete:${project.repo}`, async () => this.enforceClient(project).autoDeletesBranches(), { freshMs: 5 * 60_000, waitMs, about: { project: project.id } });
    if ('value' in r) return r.value;
    if (r.error instanceof Late) late?.();
    return null;
  }

  /** The branch GitHub names as the repository's default, for the settings page. Null: not readable yet. */
  async repoDefaultBranch(project: ProjectConfig, waitMs = this.readTimeoutMs, late?: () => void): Promise<string | null> {
    const r = await this.kept.get(`branch:${project.repo}`, () => this.hostOf(project).getDefaultBranch(), { freshMs: 5 * 60_000, waitMs, about: { project: project.id } });
    if ('value' in r) return r.value;
    if (r.error instanceof Late) late?.();
    return null;
  }

  /**
   * A PR's head branch read from GitHub, for PRs judged before Masna stored branch names. A PR's head
   * branch never changes; null when GitHub cannot be asked.
   */
  async prBranchName(project: ProjectConfig, pr: number): Promise<{ name: string; fromFork: boolean } | null> {
    const r = await this.kept.get(`head:${project.repo}#${pr}`, async () => {
      const b = await this.enforceClient(project).prBranch(pr);
      return b.head ? { name: b.head, fromFork: b.fromFork } : null;
    }, { freshMs: Infinity, retryMs: 0, waitMs: this.readTimeoutMs, final: () => true, about: { project: project.id, pr } });
    return 'value' in r ? r.value : null;
  }

  /** "Restore" from the PR page: the branch Masna deleted comes back at its last commit. */
  async restoreBranchNow(project: ProjectConfig, pr: number, by: string) {
    const r = await restore({ client: () => this.enforceClient(project), state: this.branchState, ledger: this.ledger }, project, pr, by);
    if (r.ok) this.note(project.id, pr, `branch ${r.result.branch} restored by ${by}`);
    return r;
  }

  /** "Delete branch" from a merged or closed PR's page. */
  async deleteBranchNow(project: ProjectConfig, pr: number, by: string): Promise<BranchResult> {
    const r = await deleteNow({ client: () => this.enforceClient(project), state: this.branchState, ledger: this.ledger }, project, pr, by, await baseBranchOf(project, this.deps.hostFor(project)));
    this.note(project.id, pr, branchNote(r));
    return r;
  }

  get workers(): WorkerSettings {
    return { ...this.workerCfg };
  }

  /** Applies new worker settings now: more slots start at once, fewer let running jobs finish. */
  setWorkers(w: WorkerSettings): void {
    this.workerCfg = { ...w };
    containerLimits.cpus = w.containerCpus;
    containerLimits.memoryGb = w.containerMemoryGb;
    if (!this.stopped) void this.drain();
  }

  /**
   * Claims and runs queued jobs in two lanes until the queue is empty or each lane is full: quick
   * jobs (judge, merge, outcome, Linear) and agent jobs (tasks, which may run a container for
   * minutes), so a long build never holds up a merge. `concurrency` caps both lanes (tests).
   */
  async drain(concurrency?: number): Promise<void> {
    const cap = { jobs: concurrency ?? this.workerCfg.jobs, agents: concurrency ?? this.workerCfg.agents };
    for (const lane of ['jobs', 'agents'] as const) {
      while (!this.stopped && this.lanes[lane] < cap[lane]) {
        const job = await this.ledger.claimNext(lane);
        if (!job) break;
        this.lanes[lane]++;
        this.running++;
        this.active.set(job.id, { job, startedAt: new Date().toISOString(), lane });
        void this.runJob(job)
          .then(() => this.ledger.completeJob(job.id))
          .catch(async (e) => {
            await this.noteFailedJob(job, (e as Error).message);
            await this.ledger.failJob(job, (e as Error).message);
          })
          .finally(() => {
            this.lanes[lane]--;
            this.running--;
            this.active.delete(job.id);
            if (!this.stopped) void this.drain(concurrency);
          });
      }
    }
  }

  private boards = new Map<string, BoardState>();

  /** Queues what a sync with Linear or the board changed. */
  private async took(project: ProjectConfig, name: string, kind: string, r: PullResult): Promise<void> {
    for (const id of r.touched) await this.ledger.enqueue(project.id, id, 'task', `${kind}: changed`);
    if (r.created || r.commands) this.note(project.id, 0, `${name}: ${r.created} new task(s), ${r.commands} command(s)`);
  }

  private boardProjects(ids?: string[]): ProjectConfig[] {
    return this.tasks ? this.cfg.projects.filter((p) => p.pipeline && p.board && (!ids || ids.includes(p.id))) : [];
  }

  private boardState(id: string): BoardState {
    let st = this.boards.get(id);
    if (!st) this.boards.set(id, (st = { at: 0, next: 0 }));
    return st;
  }

  /** Checks one project's board now. A check already going on is shared, so a card is never taken twice. */
  private checkBoard(project: ProjectConfig, now = Date.now()): Promise<PullResult> {
    const st = this.boardState(project.id);
    if (st.running) return st.running;
    const sync = this.tasks!.trackerFor(project)!;
    const everyMs = this.pollSeconds > 0 ? Math.min(BOARD_CHECK_MS, this.pollSeconds * 1000) : BOARD_CHECK_MS;
    const wait = () => boardWaitMs('limit' in sync ? sync.limit() : null, everyMs, now);
    st.at = now;
    st.running = (async () => {
      try {
        const r = await sync.pull();
        await this.took(project, 'GitHub board', 'board', r);
        st.next = now + wait();
        st.error = undefined;
        return r;
      } catch (e) {
        st.next = now + Math.max(BOARD_RETRY_MS, wait());
        throw e;
      } finally {
        st.running = undefined;
      }
    })();
    return st.running;
  }

  /**
   * Looks at every board that is due: far more often than the rest of a poll, so a new card is
   * picked up in seconds. It goes around the job queue, which would keep a row for every look.
   */
  async watchBoards(now = Date.now()): Promise<void> {
    await Promise.all(this.boardProjects().filter((p) => now >= this.boardState(p.id).next).map(async (p) => {
      // No token: nothing to do, and no point reading the .env file again every second.
      if (!this.tasks!.trackerFor(p)) {
        this.boardState(p.id).next = now + BOARD_RETRY_MS;
        return;
      }
      try {
        await this.checkBoard(p, now);
      } catch (e) {
        const st = this.boardState(p.id);
        const error = (e as Error).message;
        if (st.error !== error) this.note(p.id, 0, `could not check the GitHub board: ${error}`);
        st.error = error;
      }
    }));
  }

  /** Checks boards because a person asked, or came back to the app. */
  async syncBoards(ids?: string[], now = Date.now()): Promise<{ boards: number; created: number; errors: string[] }> {
    const projects = this.boardProjects(ids);
    const out = { boards: projects.length, created: 0, errors: [] as string[] };
    await Promise.all(projects.map(async (p) => {
      const st = this.boardState(p.id);
      if (!this.tasks!.trackerFor(p)) {
        out.errors.push(`${p.id}: the token in ${p.board!.tokenEnv} is not set`);
        return;
      }
      if (!st.running && now - st.at < BOARD_FRESH_MS) return;
      try {
        out.created += (await this.checkBoard(p, now)).created;
      } catch (e) {
        out.errors.push(`${p.id}: ${(e as Error).message}`);
      }
    }));
    return out;
  }

  /**
   * Cheap change detection: queues an open PR only when its head commit changed,
   * it is still waiting on CI, or the project's policy changed. Also queues
   * outcome sync for judged PRs that merged since we last looked.
   */
  async poll(ids?: string[]): Promise<void> {
    for (const project of this.cfg.projects.filter((p) => !ids || ids.includes(p.id))) {
      try {
        const host = this.deps.hostFor(project);
        const latest = await this.ledger.latestDecisions(project.id);
        const byPr = new Map(latest.map((d) => [d.prNumber, d]));
        const policyHash = (await loadPolicy(project, host)).hash;
        const openPrs = await host.listPullRequests('open', 100);
        for (const pr of openPrs) {
          if (this.isNotMine(project.id, pr.number, pr.headSha)) continue;
          const last = byPr.get(pr.number);
          const why = !last
            ? 'poll: new PR'
            : pr.headSha && last.headSha !== pr.headSha
              ? 'poll: new commit'
              : last.policyHash !== policyHash
                ? 'poll: policy changed'
                : last.verdict === 'pending'
                  ? 'poll: CI was pending'
                  : project.mode === 'advisory' && (await this.ledger.getReport(project.id, pr.number, project.advisoryChannel))?.headSha !== last.headSha
                    ? 'poll: advisory not posted'
                    : null;
          if (why) await this.ledger.enqueue(project.id, pr.number, 'gate', why);
        }
        const judged = new Set(latest.map((d) => d.prNumber));
        const outcomes = await this.ledger.outcomes(project.id);
        const auto = this.enforce ? await this.enforce.state.autoMerged(project.id) : new Set<number>();
        for (const pr of await host.listPullRequests('merged', 30)) {
          const known = outcomes.get(`${project.id}#${pr.number}`);
          if (judged.has(pr.number) && known?.state !== 'merged') await this.ledger.enqueue(project.id, pr.number, 'outcome', 'poll: merged');
          // PRs the factory merged alone are watched for reverts and late objections.
          else if (auto.has(pr.number) && this.dueForWatch(project.id, pr.number, pr.mergedAt)) await this.ledger.enqueue(project.id, pr.number, 'outcome', 'poll: watch auto-merged');
        }
        if (this.enforce && project.mode === 'enforce') await this.pollEnforce(project, host, openPrs);
        // Webhooks can be missed and the service may have restarted: look at every watch still open.
        if (this.reverts && this.watchable(project)) {
          for (const w of await this.reverts.store.open(project.id)) await this.ledger.enqueue(project.id, w.pr, 'revert', 'poll: watch');
        }
        if (project.pipeline && this.tasks) {
          if (project.linear) await this.ledger.enqueue(project.id, 0, 'linear', 'poll: Linear');
          if (project.board) await this.ledger.enqueue(project.id, 0, 'board', 'poll: GitHub board');
          await this.tasks.pipeline.reconcile(project.id, await this.ledger.outcomes(project.id));
          await this.tasks.pipeline.compactProof(); // at most once a week, across projects
          await this.tasks.pipeline.sweepSessions(); // tasks ended elsewhere (Linear, the board)
          // Resume tasks that were mid-step when the service stopped (the queue drops duplicates).
          for (const t of await this.tasks.store.list(project.id)) {
            if (AUTOMATIC_STATES.includes(t.state)) await this.ledger.enqueue(project.id, t.id, 'task', 'poll: resume');
          }
        }
        this.pollStatus.set(project.id, { at: new Date().toISOString(), ok: true, openPrs: openPrs.length });
      } catch (e) {
        const error = (e as Error).message;
        this.pollStatus.set(project.id, { at: new Date().toISOString(), ok: false, error });
        this.deps.log(`[${project.id}] poll failed: ${error}`);
      }
    }
    this.lastPoll = new Date().toISOString();
  }

  /** Queues a sweep when the kill switch or the tiers changed since the last look. The sweep re-judges open PRs. */
  private async switchesChanged(project: ProjectConfig, reason: string): Promise<boolean> {
    const state = this.enforce!.state;
    const snapshot = JSON.stringify({ kill: (await state.killed(project.id)).on, tiers: [...(await state.tiersOn(project.id))].sort() });
    const key = `enforce:swept:${project.id}`;
    if ((await state.cursor(key)) === snapshot) return false;
    await state.setCursor(key, snapshot);
    await this.ledger.enqueue(project.id, 0, 'enforce', reason);
    return true;
  }

  /** Every 30 seconds, even with polling off: a kill switch set from the CLI must not wait for a poll. */
  async watchSwitches(): Promise<void> {
    if (!this.enforce) return;
    for (const p of this.cfg.projects.filter((x) => x.mode === 'enforce')) {
      try {
        await this.switchesChanged(p, 'enforcement changed');
      } catch (e) {
        this.note(p.id, 0, `could not check the kill switch: ${(e as Error).message}`);
      }
    }
  }

  /** Whether a task still owes the person a manual step on this PR: until then it does not merge on its own. */
  private async stepsOwed(p: ProjectConfig, pr: number): Promise<boolean> {
    if (!this.tasks) return false;
    const task = (await this.tasks.store.list(p.id)).find((t) => t.prNumber === pr && t.source !== 'pr');
    return task ? stepsPending(await this.tasks.pipeline.manualSteps(task.id)) : false;
  }

  /** Waits already ended, by project#pr@head: one CI result asks for one new decision. */
  private ciDone = new Set<string>();

  /**
   * A PR judged while CI ran is re-checked every 2 minutes. In between, this reads only its checks
   * (no diff, no AI) and judges it as soon as they finish.
   */
  async watchCi(): Promise<void> {
    for (const project of this.cfg.projects) {
      try {
        const outcomes = await this.ledger.outcomes(project.id);
        for (const d of await this.ledger.latestDecisions(project.id)) {
          const state = outcomes.get(`${project.id}#${d.prNumber}`)?.state;
          if (state === 'merged' || state === 'closed') continue;
          // In enforce mode the check can also wait for a listed check that has not reported yet.
          const report = this.enforce && project.mode === 'enforce' ? await this.ledger.getReport(project.id, d.prNumber, 'enforce') : null;
          const listed = report?.headSha === d.headSha && report.verdict.startsWith('pending||waiting for CI');
          // A PR a person has to approve still gets judged while CI runs: a stuck task reopens on green CI.
          const running = d.verdict === 'pending' || d.checks === 'pending';
          if (!running && !listed) continue;
          const host = this.deps.hostFor(project);
          let done = listed && (await this.enforce!.enforcer.ciNow(project, d.headSha, await baseBranchOf(project, host))).state !== 'pending';
          if (!done && running && host.listChecks) {
            const runs = (await host.listChecks(d.headSha)).filter((r) => r.name !== GATE_CHECK);
            done = runs.length > 0 && !runs.some((r) => r.state === 'pending');
          }
          const key = `${project.id}#${d.prNumber}@${d.headSha}`;
          if (!done) this.ciDone.delete(key);
          else if (!this.ciDone.has(key)) {
            this.ciDone.add(key);
            await this.ledger.enqueue(project.id, d.prNumber, 'gate', 'CI finished', 0, { sooner: true });
          }
        }
      } catch (e) {
        this.note(project.id, 0, `could not check CI: ${(e as Error).message}`);
      }
    }
  }

  /** Phase 3 polling: kill-switch/tier changes, stale checks, and merge-queue groups. */
  private async pollEnforce(project: ProjectConfig, host: GitHost, openPrs: PullRequestSummary[]): Promise<void> {
    const { state, enforcer } = this.enforce!;
    if (await this.switchesChanged(project, 'poll: enforcement changed')) {
      for (const pr of openPrs) await this.ledger.enqueue(project.id, pr.number, 'gate', 'poll: enforcement changed');
    }
    for (const pr of openPrs) {
      const r = await this.ledger.getReport(project.id, pr.number, 'enforce');
      if (r && Date.now() - Date.parse(r.postedAt) > CHECK_REFRESH_POLL_MS) await this.ledger.enqueue(project.id, pr.number, 'gate', 'poll: refresh the check');
      else if (!r || (pr.headSha && r.headSha !== pr.headSha)) await this.ledger.enqueue(project.id, pr.number, 'gate', 'poll: check not posted');
    }
    const defaultBranch = await baseBranchOf(project, host);
    if ((await enforcer.rules(project, defaultBranch)).rules.mergeQueue) {
      for (const e of await this.enforceClient(project).queueEntries(defaultBranch)) {
        if (e.groupSha && !(await state.cursor(`enforce:group:${project.id}:${e.groupSha}`))) await this.ledger.enqueue(project.id, e.pr, 'enforce', `group:${e.groupSha}`);
      }
    }
  }

  /** Whether a pull request is still open, for the dashboard; false when GitHub cannot say. */
  async prOpen(p: ProjectConfig, pr: number): Promise<boolean> {
    const r = await this.kept.get(`state:${p.repo}#${pr}`, () => this.prStateOf(p, pr), { freshMs: 30_000, waitMs: this.viewTimeoutMs, about: { project: p.id } });
    return 'value' in r && r.value === 'open';
  }

  async prStateOf(p: ProjectConfig, pr: number): Promise<string> {
    return (await this.hostOf(p).getPullRequest(pr)).state;
  }

  /** The repo's shared memory for the dashboard. Agent runs read it fresh (tasks/wiring.ts). */
  memoryOf(p: ProjectConfig): ReturnType<typeof readMemory> {
    return this.keptFile(p, 'memory', () => readMemory(p, this.hostOf(p)));
  }

  /** The repo's MASNA.md for the dashboard. Agent runs read it fresh (tasks/wiring.ts). */
  rulesOf(p: ProjectConfig): ReturnType<typeof readRules> {
    return this.keptFile(p, 'rules', () => readRules(p, this.hostOf(p)));
  }

  async forgetRules(p: ProjectConfig): Promise<void> {
    await this.kept.forget(`rules:${p.repo}`);
  }

  private async keptFile<T>(p: ProjectConfig, what: string, read: () => Promise<T>): Promise<T> {
    const r = await this.kept.get(`${what}:${p.repo}`, read, { freshMs: 30_000, waitMs: this.viewTimeoutMs, about: { project: p.id } });
    if ('error' in r) throw r.error;
    return r.value;
  }

  /** Where the branch rules on GitHub do not match how this project merges, as the dashboard shows it. */
  async protectionProblemsFor(p: ProjectConfig, waitMs = this.viewTimeoutMs): Promise<string[]> {
    const s = enforceSettings(p);
    const key = `protection:${p.repo}:${p.baseBranch ?? ''}:${s.style}:${s.identity}:${Boolean(p.allowUnprotectedBranch)}`;
    const r = await this.kept.get(key, async () => (await this.enforce!.enforcer.rules(p, await this.defaultBranchFor(p))).problems, { freshMs: 60_000, waitMs, about: { project: p.id } });
    if ('error' in r) throw r.error;
    return r.value;
  }

  /** How long a dashboard read waits on GitHub, when nothing is kept, before showing what it has without it. */
  readTimeoutMs = 3_000;
  /** The same for a page that is nothing without the read. */
  viewTimeoutMs = 15_000;

  async defaultBranchFor(p: ProjectConfig, waitMs = this.viewTimeoutMs): Promise<string> {
    if (p.baseBranch) return p.baseBranch;
    const r = await this.kept.get(`branch:${p.repo}`, () => this.hostOf(p).getDefaultBranch(), { freshMs: 5 * 60_000, waitMs, about: { project: p.id } });
    if ('error' in r) throw r.error;
    return r.value;
  }

  /** The policy as the dashboard shows it. What Masna decides reads it fresh with loadPolicy. */
  async policyFor(p: ProjectConfig, waitMs = this.viewTimeoutMs): Promise<LoadedPolicy> {
    if (p.localPolicy) return loadPolicy(p, this.hostOf(p));
    const r = await this.kept.get(`policy:${p.repo}:${p.policyPath}`, async () => {
      const host = this.hostOf(p);
      const branch = await host.getDefaultBranch();
      return { branch, text: await host.readFile(branch, p.policyPath) };
    }, { freshMs: 30_000, waitMs, about: { project: p.id } });
    if ('error' in r) throw r.error;
    const { branch, text } = r.value;
    return loadPolicy(p, { getDefaultBranch: async () => branch, readFile: async () => text } as unknown as GitHost);
  }

  private builtinReasons(): Record<string, string> {
    const value: Record<string, string> = {};
    for (const t of [...BUILTIN_TRIPWIRES, ...BUILTIN_CONTENT_TRIPWIRES]) if (t.reason) value[t.name] = t.reason;
    return value;
  }

  /**
   * Tripwire name → the reason its policy gives; built-ins only when the policy cannot be read or GitHub is slow.
   */
  async tripwireReasons(projectId: string): Promise<Record<string, string>> {
    const value = this.builtinReasons();
    const project = this.project(projectId);
    if (!project) return value;
    const r = await this.kept.get(`reasons:${project.repo}:${project.policyPath}`, async () => {
      const { policy } = await loadPolicy(project, this.hostOf(project));
      return Object.fromEntries([...policy.tripwires, ...policy.contentTripwires].filter((t) => t.reason).map((t) => [t.name, t.reason!]));
    }, { freshMs: 300_000, waitMs: this.readTimeoutMs, about: { project: projectId } });
    return 'value' in r ? { ...value, ...r.value } : value;
  }

  /**
   * A commit's check runs, read from GitHub again after 60 s; null when they cannot be read. With
   * `finished` (the PR is merged or closed), runs that are all done are never read again.
   */
  async checkRunsFor(projectId: string, sha: string, about: { pr?: number; finished?: boolean } = {}): Promise<{ name: string; state: CheckState }[] | null> {
    const project = this.project(projectId);
    if (!project) return null;
    const r = await this.kept.get(`checks:${project.repo}:${sha}`, async () => {
      const host = this.hostOf(project);
      return host.listChecks ? await host.listChecks(sha) : null;
    }, {
      freshMs: 60_000,
      waitMs: this.readTimeoutMs,
      final: about.finished ? (runs) => Boolean(runs?.every((c) => c.state !== 'pending')) : undefined,
      about: { project: projectId, pr: about.pr },
    });
    return 'value' in r ? r.value : null;
  }

  /** Why a commit's CI failed (failed step and first error lines); null when it cannot be read. */
  async failingChecksFor(projectId: string, sha: string, pr?: number): Promise<FailingCheck[] | null> {
    const project = this.project(projectId);
    if (!project) return null;
    const r = await this.kept.get(`failing:${project.repo}:${sha}`, async () => {
      const host = this.hostOf(project);
      return host.failingChecks ? host.failingChecks(sha) : null;
    }, { freshMs: 120_000, waitMs: this.readTimeoutMs, about: { project: projectId, pr } });
    return 'value' in r ? r.value : null;
  }

  start(opts: { pollSeconds: number; concurrency?: number }): void {
    this.pollSeconds = opts.pollSeconds;
    // One machine runs one factory: whatever a previous run left 'running' is not running any more.
    // Closed before its job goes back to the queue, so no new run is mistaken for a left one.
    const left = this.cfg.deployment === 'individual' ? this.ledger.closeLeftRuns() : Promise.resolve();
    void left.then(() => this.ledger.requeueStale(this.cfg.deployment === 'individual' ? 0 : undefined));
    const tick = () => void this.drain(opts.concurrency);
    this.timers.push(setInterval(tick, 2_000));
    this.timers.push(setInterval(() => this.reloadConfig(), 2_000));
    if (this.enforce) this.timers.push(setInterval(() => void this.watchSwitches().then(tick), 30_000));
    if (opts.pollSeconds > 0) {
      const doPoll = () => void this.poll().then(tick);
      doPoll();
      this.timers.push(setInterval(doPoll, opts.pollSeconds * 1000));
      this.timers.push(setInterval(() => void this.watchBoards().then(tick), 1_000));
      this.timers.push(setInterval(() => void this.watchCi().then(tick), CI_WATCH_MS));
    }
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
  }
}

function readConfigText(home: string): string | null {
  try {
    return fs.readFileSync(configFile(home), 'utf8');
  } catch {
    return null;
  }
}

/** Gives `live` exactly the fields of `next`, so whoever holds it sees them. */
function replaceIn<T extends object>(live: T, next: T): T {
  for (const k of Object.keys(live) as (keyof T)[]) if (!(k in next)) delete live[k];
  return Object.assign(live, next);
}

function defaultHost(p: ProjectConfig): GitHost {
  const access = githubAccess(p);
  return new GitHubHost({ apiUrl: p.apiUrl, repo: p.repo, token: () => access.token('read') });
}

function defaultReporter(p: ProjectConfig): GitHubReporter | null {
  const access = githubAccess(p);
  if (access.via === 'tokens' && !(p.writeTokenEnv && process.env[p.writeTokenEnv])) return null;
  return new GitHubReporter({ apiUrl: p.apiUrl, repo: p.repo, token: async () => (await access.token('write')) ?? '' });
}

function branchNote(r: BranchResult): string {
  const b = r.branch ? `branch ${r.branch}` : 'branch';
  if (r.status === 'deleted') return `${b} deleted${r.retargeted?.length ? ` (moved ${r.retargeted.map((n) => `#${n}`).join(', ')} onto its base first)` : ''}`;
  if (r.status === 'gone') return `${b} was already deleted`;
  return `${b} ${r.status === 'kept' ? 'kept' : 'not deleted'}: ${r.reason ?? ''}`;
}
