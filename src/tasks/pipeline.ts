// The task pipeline: one call to advance() moves a task by exactly one step
// and queues the next step when the new state moves on its own.
//
//   new → planning → plan_review ⇢ (a person approves) → approved → building
//       → reviewing ⇄ fixing (≤ fixGrant rounds) → pr_open → done
//
// Agents only ever run inside the sandbox; git and GitHub writes happen here,
// on the host, with tokens the agents never see.

import fs from 'node:fs';
import path from 'node:path';
import type { AgentRunner, ExecResult, SandboxRun } from '../agents/runner.ts';
import { buildPrompt, fixPrompt, parseDeviations, parsePlan, parseReview, planPrompt, reviewPrompt } from '../agents/prompts.ts';
import { agentSettings, projectWorkspace, type FactoryConfig, type ProjectConfig } from '../config.ts';
import type { GitHubWriter } from '../hosts/github.ts';
import type { Workspace } from '../git/workspace.ts';
import type { Outcome } from '../ledger.ts';
import type { LinearSync } from '../linear/sync.ts';
import type { Policy } from '../policy.ts';
import { approveTask, cancelTask, reviseTask, type ApprovalResult } from './actions.ts';
import { requiredApprovers, type Actor } from './approvals.ts';
import { hashText, type TaskStore } from './store.ts';
import { AUTOMATIC_STATES, BUILD_SLOT_STATES, type AgentRole, type Finding, type Task, type TaskState } from './types.ts';

export const RETRY_DELAY_MS = 60_000;
const MAX_ATTEMPTS = 2;

export interface PipelineDeps {
  store: TaskStore;
  cfg: FactoryConfig;
  runnerFor: (p: ProjectConfig, role: AgentRole) => AgentRunner;
  sandbox: { available(): Promise<boolean>; run(o: SandboxRun): Promise<ExecResult> };
  workspace: Pick<Workspace, 'clone' | 'reset' | 'diff' | 'commitAll' | 'push' | 'fetchBranch' | 'isAncestor' | 'resetTo'>;
  writerFor: (p: ProjectConfig, token: string) => Pick<GitHubWriter, 'createPullRequest' | 'updatePullRequest' | 'branchProtected'>;
  /** Current state of a PR on GitHub, for tasks whose outcome the gate has not recorded. */
  prState?: (p: ProjectConfig, pr: number) => Promise<'open' | 'merged' | 'closed'>;
  linearFor: (p: ProjectConfig) => LinearSync | null;
  loadPolicy: (p: ProjectConfig) => Promise<{ policy: Policy; defaultBranch: string }>;
  enqueue: (taskId: number, delayMs?: number) => Promise<void>;
  log: (m: string) => void;
  /** Where tokens are read from (default: process.env). */
  env?: Record<string, string | undefined>;
}

/** A step failed in a way a retry might fix. */
class StepError extends Error {}
/** A step cannot succeed until a person changes something: go straight to stuck. */
class StuckError extends Error {}

export function branchName(t: Task): string {
  const slug = t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'task';
  return `factory/${(t.linearKey ?? String(t.id)).replace(/[^A-Za-z0-9-]/g, '')}-${slug}`;
}

export class Pipeline {
  private d: PipelineDeps;
  private busy = new Set<number>();

  constructor(deps: PipelineDeps) {
    this.d = deps;
  }

  private env(name: string | undefined): string | undefined {
    return name ? (this.d.env ?? process.env)[name] : undefined;
  }

  private project(task: Task): ProjectConfig {
    const p = this.d.cfg.projects.find((x) => x.id === task.project);
    if (!p) throw new StuckError(`project ${task.project} is no longer configured`);
    if (!p.pipeline) throw new StuckError(`the pipeline is turned off for ${p.id}`);
    return p;
  }

  private dirs(p: ProjectConfig, task: Task) {
    const base = path.join(projectWorkspace(this.d.cfg, p.id), 'tasks', String(task.id));
    return { base, repo: path.join(base, 'repo'), runs: path.join(base, 'runs') };
  }

  /** Writes the task's new state to Linear; Linear trouble never stops the pipeline. */
  private async tellLinear(p: ProjectConfig, task: Task, opts: { plan?: boolean; comment?: string } = {}): Promise<void> {
    try {
      await this.d.linearFor(p)?.push(task, opts);
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.id}: Linear update failed: ${(e as Error).message}`);
    }
  }

  private async moved(p: ProjectConfig, task: Task | null, opts: { plan?: boolean; comment?: string } = {}): Promise<Task | null> {
    if (!task) return null;
    await this.tellLinear(p, task, opts);
    if (AUTOMATIC_STATES.includes(task.state)) await this.d.enqueue(task.id, 0);
    return task;
  }

  /** Moves the task forward by one step. Safe to call any number of times. */
  async advance(taskId: number): Promise<void> {
    if (this.busy.has(taskId)) return; // another worker in this process is already on it
    this.busy.add(taskId);
    try {
      const task = await this.d.store.get(taskId);
      if (!task || !AUTOMATIC_STATES.includes(task.state)) return;
      let p: ProjectConfig;
      try {
        p = this.project(task);
      } catch (e) {
        this.d.log(`task ${task.id}: ${(e as Error).message}`);
        return;
      }
      try {
        await this.step(p, task);
      } catch (e) {
        await this.fail(p, task, e as Error);
      }
    } finally {
      this.busy.delete(taskId);
    }
  }

  private async step(p: ProjectConfig, task: Task): Promise<void> {
    const s = this.d.store;
    switch (task.state) {
      case 'new': {
        let t = task;
        if (t.source === 'dashboard' && !t.linearId) {
          try {
            t = (await this.d.linearFor(p)?.createFor(t)) ?? t;
          } catch (e) {
            this.d.log(`[${p.id}] task ${t.id}: could not create the Linear issue: ${(e as Error).message}`);
          }
        }
        await this.moved(p, await s.transition(t.id, ['new'], 'planning', { attempts: 0 }, { type: 'task.planning' }));
        return;
      }
      case 'planning':
        return this.plan(p, task);
      case 'approved': {
        const others = (await s.list(p.id)).filter((o) => o.id !== task.id && BUILD_SLOT_STATES.includes(o.state));
        if (others.length) {
          await this.d.enqueue(task.id, RETRY_DELAY_MS);
          return;
        }
        await this.moved(p, await s.transition(task.id, ['approved'], 'building', { attempts: 0 }, { type: 'task.building' }));
        return;
      }
      case 'building':
        return this.build(p, task);
      case 'reviewing':
        return this.review(p, task);
      case 'fixing':
        return this.fix(p, task);
    }
  }

  private async requireDocker(): Promise<void> {
    if (!(await this.d.sandbox.available())) throw new StuckError('Docker is not available. Start Docker, then press Retry.');
  }

  private timeoutMs(p: ProjectConfig): number {
    return agentSettings(p).timeoutMinutes * 60_000;
  }

  /** Runs one agent, records the run, returns its output, throws StepError when it fails. */
  private async agent(p: ProjectConfig, task: Task, role: AgentRole, prompt: string, readOnly: boolean): Promise<string> {
    const runner = this.d.runnerFor(p, role);
    const { repo, runs } = this.dirs(p, task);
    const runId = await this.d.store.startRun({ taskId: task.id, role, runner: runner.name, startedAt: new Date().toISOString() });
    const r = await runner.run({ role, prompt, workdir: repo, timeoutMs: this.timeoutMs(p), readOnly });
    fs.mkdirSync(runs, { recursive: true });
    const transcript = path.join(runs, `${runId}-${role}.log`);
    fs.writeFileSync(transcript, `${prompt}\n\n===== output =====\n${r.raw}`);
    const summary = r.timedOut ? `timed out after ${agentSettings(p).timeoutMinutes} min` : r.output.slice(0, 500);
    await this.d.store.finishRun(runId, { exitCode: r.exitCode, ok: r.ok, summary, usage: r.usage, transcriptPath: transcript });
    if (!r.ok) throw new StepError(`${role} agent ${r.timedOut ? 'timed out' : 'failed'}: ${summary.slice(0, 300)}`);
    return r.output;
  }

  /** Runs a repo command (install/test) in the sandbox and records it. */
  private async command(p: ProjectConfig, task: Task, role: 'install' | 'test', cmd: string): Promise<{ ok: boolean; output: string }> {
    const runId = await this.d.store.startRun({ taskId: task.id, role, runner: 'docker', startedAt: new Date().toISOString() });
    const r = await this.d.sandbox.run({ workdir: this.dirs(p, task).repo, command: ['sh', '-c', cmd], env: {}, timeoutMs: this.timeoutMs(p), network: true });
    const output = `${r.stdout}\n${r.stderr}`.trim();
    const ok = r.code === 0 && !r.timedOut;
    await this.d.store.finishRun(runId, { exitCode: r.code, ok, summary: output.slice(-500), usage: null, transcriptPath: null });
    return { ok, output };
  }

  private async plan(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    const { defaultBranch } = await this.d.loadPolicy(p);
    const { repo } = this.dirs(p, task);
    fs.rmSync(repo, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(repo), { recursive: true });
    await this.d.workspace.clone({ apiUrl: p.apiUrl, repo: p.repo, branch: defaultBranch, token: this.env(p.tokenEnv), dir: repo });
    const output = await this.agent(p, task, 'plan', planPrompt(task, task.reviseNotes), true);
    await this.d.workspace.reset(repo);
    let plan: ReturnType<typeof parsePlan>;
    try {
      plan = parsePlan(output);
    } catch (e) {
      throw new StepError(`the plan agent's answer had ${(e as Error).message}`);
    }
    await this.d.store.setExtras(task.id, { planSteps: plan.steps, planPages: plan.pages, deviations: [] });
    const t = await this.d.store.transition(
      task.id,
      ['planning'],
      'plan_review',
      { plan: plan.markdown, planHash: hashText(plan.markdown), planFiles: plan.files, planBodyHash: task.bodyHash, attempts: 0, fixRounds: 0, findings: [] },
      { type: 'task.planned', payload: { files: plan.files.length, plan_hash: hashText(plan.markdown) } },
    );
    await this.moved(p, t, { plan: true });
  }

  private async build(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    const { policy } = await this.d.loadPolicy(p);
    const { repo } = this.dirs(p, task);
    if (!fs.existsSync(repo)) throw new StuckError('the working copy is gone; press Retry to plan again');
    if (policy.pipeline.installCommand) {
      const r = await this.command(p, task, 'install', policy.pipeline.installCommand);
      if (!r.ok) throw new StepError(`install command failed: ${r.output.slice(-300)}`);
    }
    const built = await this.agent(p, task, 'build', buildPrompt(task, (await this.d.store.extras(task.id)).planSteps), false);
    await this.d.store.setExtras(task.id, { deviations: parseDeviations(built) });
    const diff = await this.d.workspace.diff(repo);
    if (!diff.files.length) throw new StuckError('the build agent made no changes');
    await this.moved(p, await this.d.store.transition(task.id, ['building'], 'reviewing', { attempts: 0 }, { type: 'task.built', payload: { files: diff.files.length } }));
  }

  private async review(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    const { policy } = await this.d.loadPolicy(p);
    const { repo } = this.dirs(p, task);
    await this.adopt(p, task, repo);
    const tests = policy.pipeline.testCommand ? await this.command(p, task, 'test', policy.pipeline.testCommand) : { ok: true, output: 'No test_command in the policy.' };
    const diff = await this.d.workspace.diff(repo);
    const extras = await this.d.store.extras(task.id);
    const output = await this.agent(p, task, 'review', reviewPrompt(task, diff.patch, tests, extras.planSteps, extras.deviations), true);
    await this.d.workspace.reset(repo); // the reviewer may not edit; staged build changes survive
    let review: { summary: string; findings: Finding[] };
    try {
      review = parseReview(output);
    } catch (e) {
      throw new StepError(`the review agent's answer had ${(e as Error).message}`);
    }
    const findings = [...review.findings];
    if (!tests.ok) findings.unshift({ severity: 'blocking', message: `Tests failed:\n${tests.output.slice(-1500)}` });
    const drift = await this.drift(p, task, policy, diff.files);
    if (drift) findings.push({ severity: 'minor', message: drift });
    const blocking = findings.filter((f) => f.severity === 'blocking');
    const s = this.d.store;
    // A person may have cancelled while the reviewer ran: never push or open a PR for a task that moved on.
    const stillReviewing = async () => (await s.get(task.id))?.state === 'reviewing';
    if (!blocking.length) {
      if (!(await stillReviewing())) return;
      const pr = await this.openPr(p, task, false, review.summary, findings);
      const t = await s.transition(task.id, ['reviewing'], 'pr_open', { ...pr, findings, attempts: 0 }, { type: 'task.pr_opened', payload: { pr: pr.prNumber } });
      if (!t) await this.orphanedPr(task, pr);
      await this.moved(p, t);
      return;
    }
    if (task.fixRounds < task.fixGrant) {
      await this.moved(p, await s.transition(task.id, ['reviewing'], 'fixing', { findings, attempts: 0 }, { type: 'task.review_blocked', payload: { blocking: blocking.length } }));
      return;
    }
    if (!(await stillReviewing())) return;
    const pr = await this.openPr(p, task, true, review.summary, findings);
    const reason = `review found blocking problems after ${task.fixRounds} fix rounds; a draft PR is open. Fix it by hand, or press Retry for 2 more rounds.`;
    await this.moved(
      p,
      await s.transition(task.id, ['reviewing'], 'stuck', { ...pr, findings, stuckReason: reason, resumeState: 'fixing', attempts: 0 }, {
        type: 'task.stuck',
        payload: { reason: 'fix limit', pr: pr.prNumber },
      }),
    );
  }

  private async fix(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    await this.adopt(p, task, this.dirs(p, task).repo);
    const extras = await this.d.store.extras(task.id);
    const fixed = parseDeviations(await this.agent(p, task, 'fix', fixPrompt(task, task.findings, extras.planSteps), false));
    // Latest reason per step wins.
    const merged = new Map(extras.deviations.map((d) => [d.step, d]));
    for (const d of fixed) merged.set(d.step, d);
    await this.d.store.setExtras(task.id, { deviations: [...merged.values()].sort((a, b) => a.step - b.step) });
    await this.moved(p, await this.d.store.transition(task.id, ['fixing'], 'reviewing', { fixRounds: task.fixRounds + 1, attempts: 0 }, { type: 'task.fixed', payload: { round: task.fixRounds + 1 } }));
  }

  /** If a person pushed to the task's branch since the factory did, carry on from their commits. */
  private async adopt(p: ProjectConfig, task: Task, repo: string): Promise<void> {
    const token = this.env(p.pushTokenEnv);
    if (!task.branch || !token) return;
    const remote = await this.d.workspace.fetchBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: task.branch, token });
    if (remote && !(await this.d.workspace.isAncestor(repo, remote))) {
      await this.d.workspace.resetTo(repo, remote);
      await this.d.store.update(task.id, {}, { type: 'task.adopted', payload: { branch: task.branch, sha: remote } });
    }
  }

  /**
   * Files the build touched that the approved plan did not list, when an approval rule guards them.
   * Returned as a note for the PR, and said once on the Linear issue.
   */
  private async drift(p: ProjectConfig, task: Task, policy: Policy, files: string[]): Promise<string | null> {
    const key = `drift:${task.id}`;
    const seen: string[] = JSON.parse((await this.d.store.getCursor(key)) || '[]');
    const all = [...new Set([...seen, ...files.filter((f) => !task.planFiles.includes(f))])].sort();
    await this.d.store.setCursor(key, JSON.stringify(all));
    const guarded = all.filter((f) => requiredApprovers(policy, [f]) !== null);
    if (!guarded.length) return null;
    const who = requiredApprovers(policy, guarded) ?? [];
    const note = `The build changed guarded files the approved plan did not list: ${guarded.join(', ')}. Their approvers (${who.join(', ')}) should look at this PR.`;
    const noted = `drift_noted:${task.id}`;
    if ((await this.d.store.getCursor(noted)) !== guarded.join(',')) {
      await this.d.store.setCursor(noted, guarded.join(','));
      await this.tellLinear(p, task, { comment: note });
    }
    return note;
  }

  private async orphanedPr(task: Task, pr: Pick<Task, 'branch' | 'prNumber' | 'prUrl'>): Promise<void> {
    await this.d.store.update(task.id, pr, { type: 'task.pr_after_cancel', payload: { pr: pr.prNumber } });
    this.d.log(`task ${task.id}: PR #${pr.prNumber} was opened just as the task was cancelled; close it on GitHub if it is not wanted`);
  }

  private prBody(task: Task, summary: string, findings: Finding[], draft: boolean): string {
    const lines = [
      `Opened by the software factory for ${task.linearUrl ? `[${task.linearKey}](${task.linearUrl})` : `task #${task.id}`}.`,
      `Plan approved by ${task.approvedBy ?? 'unknown'} (${task.approvedVia ?? 'unknown'}).`,
      '',
      draft ? '> **Draft:** the reviewer still has blocking findings after the fix rounds. A person needs to look.' : '',
      '## Plan',
      '',
      task.plan ?? '',
      '',
      '## Factory review',
      '',
      summary || '(no summary)',
    ];
    if (findings.length) {
      lines.push('', '| Severity | Where | Finding |', '|---|---|---|');
      for (const f of findings) lines.push(`| ${f.severity} | ${f.file ?? ''} | ${f.message.split('\n')[0].replaceAll('|', '\\|')} |`);
    }
    return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
  }

  private async openPr(p: ProjectConfig, task: Task, draft: boolean, summary: string, findings: Finding[]): Promise<Pick<Task, 'branch' | 'prNumber' | 'prUrl'>> {
    const token = this.env(p.pushTokenEnv);
    if (!token) throw new StuckError(`${p.pushTokenEnv} is not set, so the factory cannot push the branch`);
    const { defaultBranch } = await this.d.loadPolicy(p);
    const writer = this.d.writerFor(p, token);
    // The push token could push anywhere it is allowed to; a protected default branch is what stops that.
    if (!(await writer.branchProtected(defaultBranch))) {
      throw new StuckError(`the default branch ${defaultBranch} of ${p.repo} is not protected. Protect it (require a pull request), then press Retry.`);
    }
    const { repo } = this.dirs(p, task);
    const branch = task.branch ?? branchName(task);
    const diff = await this.d.workspace.diff(repo);
    if (diff.files.length) await this.d.workspace.commitAll(repo, `${task.title}\n\nFactory task ${task.linearKey ?? `#${task.id}`}.`);
    const remote = await this.d.workspace.fetchBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch, token });
    if (remote && !(await this.d.workspace.isAncestor(repo, remote))) {
      throw new StuckError(`someone pushed to ${branch} after the factory did. Press Retry to carry on from their commits.`);
    }
    await this.d.workspace.push({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch, token, expect: remote });
    const body = this.prBody(task, summary, findings, draft);
    if (task.prNumber) {
      await writer.updatePullRequest(task.prNumber, { body });
      return { branch, prNumber: task.prNumber, prUrl: task.prUrl };
    }
    const pr = await writer.createPullRequest({ head: branch, base: defaultBranch, title: task.title, body, draft });
    return { branch, prNumber: pr.number, prUrl: pr.url };
  }

  private async fail(p: ProjectConfig, task: Task, e: Error): Promise<void> {
    const msg = e.message.slice(0, 600);
    this.d.log(`[${p.id}] task ${task.id} (${task.state}): ${msg}`);
    const s = this.d.store;
    const attempts = task.attempts + 1;
    if (e instanceof StuckError || attempts >= MAX_ATTEMPTS) {
      const t = await s.transition(task.id, [task.state], 'stuck', { stuckReason: msg, resumeState: task.state, attempts: 0 }, {
        type: 'task.stuck',
        payload: { from: task.state, reason: msg },
      });
      await this.moved(p, t);
      return;
    }
    await s.update(task.id, { attempts }, { type: 'task.step_failed', payload: { state: task.state, attempt: attempts, error: msg } });
    await this.d.enqueue(task.id, RETRY_DELAY_MS);
  }

  // --- human decisions --------------------------------------------------------

  /** Who may approve this task's plan: a list, null for anyone, or the error that stopped the policy being read. */
  async approversFor(task: Task): Promise<string[] | null | { error: string }> {
    const p = this.d.cfg.projects.find((x) => x.id === task.project);
    if (!p) return { error: `project ${task.project} is no longer configured` };
    try {
      return requiredApprovers((await this.d.loadPolicy(p)).policy, task.planFiles);
    } catch (e) {
      return { error: (e as Error).message };
    }
  }

  private async policyFor(p: ProjectConfig): Promise<Policy | { error: string }> {
    try {
      return (await this.d.loadPolicy(p)).policy;
    } catch (e) {
      return { error: `could not read the policy: ${(e as Error).message}` };
    }
  }

  /** `planHash`, when given, must match the current plan: an approval is for the plan the person read. */
  async approve(taskId: number, actor: Actor, planHash?: string): Promise<ApprovalResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return { ok: false, need: [], reason: 'no such task' };
    if (task.state !== 'plan_review') return { ok: false, need: [], reason: `the task is ${task.state.replace('_', ' ')}, not waiting for approval` };
    const p = this.project(task);
    const policy = await this.policyFor(p);
    if ('error' in policy) return { ok: false, need: [], reason: policy.error };
    const r = await approveTask(this.d.store, policy, task, actor, 'dashboard', planHash);
    if (r.ok) await this.moved(p, r.task);
    return r;
  }

  async revise(taskId: number, notes: string, actor: Actor, planHash?: string): Promise<ApprovalResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return { ok: false, need: [], reason: 'no such task' };
    if (task.state !== 'plan_review') return { ok: false, need: [], reason: `the task is ${task.state.replace('_', ' ')}, not waiting for approval` };
    const p = this.project(task);
    const policy = await this.policyFor(p);
    if ('error' in policy) return { ok: false, need: [], reason: policy.error };
    const r = await reviseTask(this.d.store, policy, task, notes, actor, 'dashboard', planHash);
    if (r.ok) await this.moved(p, r.task);
    return r;
  }

  /** Resumes a stuck task. After the fix limit, a retry grants 2 more fix rounds. */
  async retry(taskId: number, by = 'dashboard'): Promise<Task | null> {
    const task = await this.d.store.get(taskId);
    if (!task || task.state !== 'stuck') return null;
    const p = this.project(task);
    const resume: TaskState = task.resumeState && AUTOMATIC_STATES.includes(task.resumeState) ? task.resumeState : 'planning';
    const grant = resume === 'fixing' && task.fixRounds >= task.fixGrant ? task.fixGrant + 2 : task.fixGrant;
    const t = await this.d.store.transition(task.id, ['stuck'], resume, { stuckReason: null, resumeState: null, attempts: 0, fixGrant: grant }, {
      type: 'task.retried',
      payload: { by, resume, fix_grant: grant },
    });
    return this.moved(p, t);
  }

  async cancel(taskId: number, by = 'dashboard'): Promise<Task | null> {
    const task = await this.d.store.get(taskId);
    if (!task) return null;
    const t = await cancelTask(this.d.store, task, by);
    const p = this.d.cfg.projects.find((x) => x.id === task.project);
    if (t && p) await this.tellLinear(p, t);
    return t;
  }

  /** Closes tasks whose PRs were merged or closed (outcomes come from the gate's outcome sync). */
  async reconcile(projectId: string, outcomes: Map<string, Outcome>): Promise<void> {
    const p = this.d.cfg.projects.find((x) => x.id === projectId);
    for (const t of (await this.d.store.list(projectId)).filter((x) => x.prNumber && (x.state === 'pr_open' || x.state === 'stuck'))) {
      let state = outcomes.get(`${projectId}#${t.prNumber}`)?.state;
      // Poll mode records outcomes only for judged, merged PRs: ask GitHub about the rest.
      if ((!state || state === 'open') && p && this.d.prState) {
        try {
          state = await this.d.prState(p, t.prNumber!);
        } catch (e) {
          this.d.log(`[${projectId}] task ${t.id}: could not read PR #${t.prNumber}: ${(e as Error).message}`);
        }
      }
      if (!state || state === 'open') continue;
      const to: TaskState = state === 'merged' ? 'done' : 'cancelled';
      const moved = await this.d.store.transition(t.id, ['pr_open', 'stuck'], to, {}, { type: `task.${to}`, payload: { by: 'github', pr: t.prNumber } });
      if (moved && p) await this.tellLinear(p, moved);
    }
  }
}
