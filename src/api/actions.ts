// Every action the dashboard can take, in one place. The old HTML form routes and the new
// JSON API both call these, so a permission rule can never differ between them.

import { findingKey, followUpTask } from '../tasks/asks.ts';
import type { Finding } from '../tasks/types.ts';
import { runEnforce } from '../cli-enforce.ts';
import { graduationReport } from '../enforce/state.ts';
import { loadPolicy } from '../gate.ts';
import type { FactoryService } from '../service.ts';
import type { ActionResult, SessionView } from './types.ts';
import { applyConfigPatch } from './config-edit.ts';
import { FactorySettings } from './factory-settings.ts';
import { TOKEN_NAME } from '../agents/login.ts';
import { SetupWork } from './setup-work.ts';
import type { PolicyFileView, RepoFileId, RepoFileView, SetupWorkView } from './types.ts';
import { isRepoFile } from '../setup/repo-files.ts';
import { baseBranchOf, saveConfig, workflowOf } from '../config.ts';
import { withTestFirst, withPlanMode } from '../workflow/workflow.ts';
import { envFilePath } from '../env-file.ts';
import { baseBranchLockReason, PRESET_INFO, workflowLockReason } from '../workflow/workflow.ts';
import { parseWorkerPatch } from './queue.ts';
import { branchBlocked, branchChoiceLocked, mergeBlocked } from './merge-here.ts';
import { setBranchChoice, type BranchChoice } from '../enforce/branch-cleanup.ts';

const ok = (extra: Partial<ActionResult> = {}): ActionResult => ({ ok: true, status: 200, ...extra });
const fail = (status: number, title: string, error: string): ActionResult & { title: string } => ({ ok: false, status, title, error });

export type TaskActionName = 'approve' | 'revise' | 'retry' | 'cancel' | 'pause' | 'resume' | 'back-to-plan' | 'accept' | 'tests-approve' | 'tests-revise';
/** What a person asks about a task's pull request and its findings (tasks/pipeline.ts askFix, dismissFinding, hint). */
/** The states in which a task's pull request is the person's to merge: it waits on them, or the task is over or handed back. */
const MERGEABLE_TASK_STATES: string[] = ['pr_open', 'done', 'cancelled', 'stuck'];

export type TaskAskName = 'fix' | 'follow-up' | 'send-back' | 'dismiss' | 'restore' | 'hint' | 'note';

export class Actions {
  /** Called after every successful action (the live stream nudges its watcher). */
  onChange?: () => void;

  private readonly d: { service: FactoryService; actor: string | null; passwordSet: boolean };
  /** The Get started card's buttons (setup without a terminal). */
  readonly setup: SetupWork;

  constructor(d: { service: FactoryService; actor: string | null; passwordSet: boolean; setup?: SetupWork }) {
    this.d = d;
    this.setup = d.setup ?? new SetupWork(d.service);
  }

  /** Who approves plans here; setApprover can name them while Masna runs. */
  get actor(): string | null {
    return this.d.actor;
  }

  /** A team dashboard without a password cannot tell people apart: anyone may stop, nobody may start. */
  private get anonymousTeam(): boolean {
    return this.d.service.cfg.deployment === 'team' && !this.d.passwordSet;
  }

  can(): SessionView['can'] {
    const anon = this.anonymousTeam;
    return {
      killOn: true,
      killOff: !anon,
      tiers: !anon,
      approve: this.d.service.cfg.deployment !== 'team' && Boolean(this.d.actor),
      merge: this.d.service.cfg.deployment !== 'team' && Boolean(this.d.actor),
      tasks: true,
      recheck: true,
      retryJobs: !anon,
      // Individual only: one person on localhost. A team dashboard cannot tell who changed what yet.
      config: this.d.service.cfg.deployment === 'individual',
    };
  }

  private done(r: ActionResult): ActionResult {
    if (r.ok) this.onChange?.();
    return r;
  }

  async poll(project?: string): Promise<ActionResult> {
    const { service } = this.d;
    if (project !== undefined && !service.project(project)) return fail(404, 'Not found', 'No such project.');
    void service.poll(project === undefined ? undefined : [project]).then(() => service.drain());
    return this.done(ok());
  }

  /** Looks at the GitHub boards now, without the rest of a poll: the Sync now button, and coming back to the app. */
  async sync(project?: string): Promise<ActionResult> {
    const { service } = this.d;
    if (project !== undefined && !service.project(project)) return fail(404, 'Not found', 'No such project.');
    const r = await service.syncBoards(project === undefined ? undefined : [project]);
    void service.drain();
    if (r.errors.length) return fail(502, 'Sync failed', r.errors.join(' '));
    const out = ok({ note: r.created ? `${r.created} new task${r.created === 1 ? '' : 's'}.` : 'Up to date.' });
    return r.created ? this.done(out) : out;
  }

  async retryFailedJobs(project?: string): Promise<ActionResult> {
    const { service } = this.d;
    if (project !== undefined && !service.project(project)) return fail(404, 'Not found', 'No such project.');
    const n = await service.ledger.retryFailed(project);
    void service.drain();
    return this.done(ok({ note: n ? `${n} job${n === 1 ? '' : 's'} back in the queue.` : 'No jobs had given up.' }));
  }

  async recheck(project: string, pr: number): Promise<ActionResult> {
    const { service } = this.d;
    const p = service.project(project);
    if (!p || !Number.isInteger(pr) || pr <= 0) return fail(404, 'Not found', 'No such project.');
    await service.enforce?.state.setRefusal(p.id, pr, null);
    await service.ledger.enqueue(p.id, pr, 'gate', 'dashboard: re-check', 0, { sooner: true });
    void service.drain();
    return this.done(ok());
  }

  /**
   * A person approves one PR at the head they saw, and the factory merges it. Refused unless the
   * gate judged that head, it is ready, and every listed CI check passes on it right now.
   */
  async approveAndMerge(project: string, pr: number, headSha: string): Promise<ActionResult> {
    const { service, actor } = this.d;
    const p = service.project(project);
    if (!p || !Number.isInteger(pr) || pr <= 0) return fail(404, 'Not found', 'No such project.');
    const blocked = await mergeBlocked(service, p, actor);
    if (blocked) return fail(403, 'Not merged', blocked);
    // Agents at work on the task behind this PR are about to push to it: what was read is not what would land.
    const atWork = service.tasks ? (await service.tasks.store.list(p.id)).find((t) => t.prNumber === pr && t.source !== 'pr' && !MERGEABLE_TASK_STATES.includes(t.state)) : undefined;
    if (atWork) return fail(409, 'Not merged', `Agents are working on this pull request again (task #${atWork.num}). It comes back to you when they are done.`);
    const [d] = await service.ledger.decisionHistory(p.id, pr);
    if (!d) return fail(404, 'Not found', 'The gate has not judged this PR yet.');
    if (!headSha || d.headSha !== headSha) return fail(409, 'Not merged', 'A newer commit arrived after you looked. Look at it again, then approve.');
    if (d.verdict === 'blocked' || d.verdict === 'not_ready' || d.verdict === 'pending') return fail(409, 'Not merged', 'The gate does not let this PR merge yet (draft, blocked or still being judged).');
    const enforce = service.enforce!;
    let ci;
    try {
      ci = await enforce.enforcer.ciNow(p, headSha, await baseBranchOf(p, service.hostOf(p)));
    } catch (e) {
      return fail(502, 'Not merged', `Could not read CI from GitHub: ${(e as Error).message}`);
    }
    // With no CI listed the person is the check: only a reported check that fails or runs holds it.
    const held = ci.unlisted ? ci.failed.length > 0 || ci.missing.length > 0 : ci.state !== 'success';
    if (held) {
      const why = ci.failed.length ? `failing: ${ci.failed.join(', ')}` : 'CI is still running';
      return fail(409, 'Not merged', `Only PRs whose CI passes can be merged here (${why}).`);
    }
    await enforce.state.setApproval(p.id, pr, { sha: headSha, by: actor!, at: new Date().toISOString() });
    await service.ledger.recordEvent(p.id, 'enforce.approved', { pr, sha: headSha, by: actor });
    await enforce.state.setRefusal(p.id, pr, null);
    await service.ledger.enqueue(p.id, pr, 'gate', `dashboard: approved by ${actor}`, 0, { sooner: true });
    void service.drain();
    return this.done(ok({ note: `Approved #${pr}. Masna merges it in a moment.` }));
  }

  /**
   * This PR's branch after merge: 'keep' or 'delete' overrides the project's setting, 'follow' goes back
   * to it. Only while the PR is open; after the merge, "Delete branch" takes over.
   */
  async branchChoice(project: string, pr: number, choice: string): Promise<ActionResult> {
    const { service, actor } = this.d;
    const p = service.project(project);
    if (!p || !Number.isInteger(pr) || pr <= 0) return fail(404, 'Not found', 'No such project.');
    const blocked = branchBlocked(service, actor);
    if (blocked) return fail(403, 'Not changed', blocked);
    if (!['keep', 'delete', 'follow'].includes(choice)) return fail(400, 'Not changed', 'Choose keep, delete or follow.');
    const outcome = (await service.ledger.outcomes(p.id)).get(`${p.id}#${pr}`);
    if (outcome && outcome.state !== 'open') return fail(409, 'Not changed', `PR #${pr} is already ${outcome.state}.`);
    if (await branchChoiceLocked(service, p.id, pr)) return fail(409, 'Not changed', `PR #${pr} is approved and merging, so this can no longer change.`);
    const value = choice === 'follow' ? null : (choice as BranchChoice);
    await setBranchChoice(service.branchState, p.id, pr, value);
    await service.ledger.recordEvent(p.id, 'branch.choice', { pr, choice: value, by: actor });
    const after = (value ?? (p.deleteBranch ? 'delete' : 'keep')) === 'delete' ? 'deleted' : 'kept';
    return this.done(ok({ note: `PR #${pr}: its branch will be ${after} after it merges.` }));
  }

  /** "Delete branch" on a merged or closed PR: the same safety checks as after a merge. */
  async deleteBranch(project: string, pr: number): Promise<ActionResult> {
    const { service, actor } = this.d;
    const p = service.project(project);
    if (!p || !Number.isInteger(pr) || pr <= 0) return fail(404, 'Not found', 'No such project.');
    const blocked = branchBlocked(service, actor);
    if (blocked) return fail(403, 'Not deleted', blocked);
    let r;
    try {
      r = await service.deleteBranchNow(p, pr, actor!);
    } catch (e) {
      return fail(502, 'Not deleted', `Could not reach GitHub: ${(e as Error).message}`);
    }
    if (r.status === 'deleted') return this.done(ok({ note: `Deleted branch ${r.branch}.` }));
    if (r.status === 'gone') return this.done(ok({ note: `Branch ${r.branch} was already deleted.` }));
    return fail(409, 'Not deleted', `Kept branch ${r.branch}: ${r.reason}.`);
  }

  /** "Restore" on a PR whose branch Masna deleted: the branch comes back at its last commit. */
  async restoreBranch(project: string, pr: number): Promise<ActionResult> {
    const { service, actor } = this.d;
    const p = service.project(project);
    if (!p || !Number.isInteger(pr) || pr <= 0) return fail(404, 'Not found', 'No such project.');
    const blocked = branchBlocked(service, actor);
    if (blocked) return fail(403, 'Not restored', blocked);
    let r;
    try {
      r = await service.restoreBranchNow(p, pr, actor!);
    } catch (e) {
      return fail(502, 'Not restored', `Could not reach GitHub: ${(e as Error).message}`);
    }
    if (!r.ok) return fail(409, 'Not restored', `${r.why.replace(/^./, (c) => c.toUpperCase())}.`);
    return this.done(ok({ note: `Restored branch ${r.result.branch}.` }));
  }

  async kill(target: string, on: boolean): Promise<ActionResult> {
    const { service } = this.d;
    const st = service.enforce?.state;
    if (!st || (target !== '*' && !service.project(target))) return fail(404, 'Not found', 'No such project, or no project uses enforce mode.');
    if (!on && this.anonymousTeam) return fail(403, 'Not allowed', 'Set MASNA_DASHBOARD_PASSWORD to resume auto-merging from the team dashboard, or use: masna kill off');
    await st.setKill(target, on, this.d.actor ?? 'dashboard');
    void service.poll(target === '*' ? undefined : [target]).then(() => service.drain());
    return this.done(ok());
  }

  async tier(project: string, tier: string, on: boolean, force: boolean): Promise<ActionResult> {
    const { service } = this.d;
    const p = service.project(project);
    const st = service.enforce?.state;
    if (!p || !st) return fail(404, 'Not found', 'No such project, or it does not use enforce mode.');
    if (this.anonymousTeam) return fail(403, 'Not allowed', 'Set MASNA_DASHBOARD_PASSWORD to switch tiers from the team dashboard, or use: masna enforce');
    if (tier !== 'low' && tier !== 'medium') return fail(400, 'Bad request', 'The tier must be low or medium.');
    try {
      const policy = (await loadPolicy(p, service.hostOf(p))).policy;
      await runEnforce({ project: p.id, tier, on, force }, { state: st, report: await graduationReport(service.ledger, st, p.id), policy, actor: this.d.actor ?? 'dashboard' });
    } catch (e) {
      return fail(409, 'Not switched', (e as Error).message);
    }
    void service.poll([p.id]).then(() => service.drain());
    return this.done(ok());
  }

  /** Changes a project's settings in masna.yml, live. Restart-only effects are named in the answer. */
  async editConfig(project: string, patch: unknown): Promise<ActionResult> {
    const { service } = this.d;
    if (service.cfg.deployment !== 'individual') return fail(403, 'Not allowed', 'A team deployment changes settings in masna.yml or with masna project set.');
    const unread = service.reloadConfig();
    if (unread) return fail(409, 'Not saved', unread);
    const p = service.project(project);
    if (!p) return fail(404, 'Not found', 'No such project.');
    let r = applyConfigPatch(p, patch);
    const imageBefore = JSON.stringify([p.agent?.stack, p.agent?.baseImage, p.agent?.image]);
    if ('error' in r) return fail(400, 'Not saved', r.error);
    if (!r.changed.length) return ok({ note: 'Nothing changed.' });
    if (r.changed.includes('workflow') && service.tasks) {
      const locked = workflowLockReason(await service.tasks.store.inFlight(p.id));
      if (locked) return fail(409, 'Not saved', locked);
    }
    if (r.changed.includes('baseBranch') && service.tasks) {
      const locked = baseBranchLockReason(await service.tasks.store.inFlight(p.id));
      if (locked) return fail(409, 'Not saved', locked);
    }
    // The file may have changed during that check: apply the patch to what it says now.
    const unreadNow = service.reloadConfig();
    if (unreadNow) return fail(409, 'Not saved', unreadNow);
    r = applyConfigPatch(p, patch);
    if ('error' in r) return fail(400, 'Not saved', r.error);
    // Change the live project object in place: the service, pipeline and enforcer all hold it.
    for (const k of Object.keys(p) as (keyof typeof p)[]) if (!(k in r.next)) delete p[k];
    Object.assign(p, r.next);
    saveConfig(service.cfg);
    const wf = r.changed.includes('workflow') ? workflowOf(p) : null;
    await service.ledger.recordEvent(p.id, 'config.changed', {
      by: this.d.actor ?? 'dashboard',
      fields: r.changed,
      ...(wf ? { workflow: { preset: wf.preset, customized: wf.customized, hash: wf.hash } } : {}),
    });
    if (p.pipeline) service.startTasks();
    const restart: string[] = [];
    if ((p.mode === 'enforce' || p.enforce) && !service.enforce) restart.push('enforce mode');
    const notes = [`Saved: ${r.changed.join(', ')}.`];
    if (restart.length) notes.push(`Restart Masna to start ${restart.join(' and ')}.`);
    if (p.linear && r.changed.includes('linear') && service.tasks && !service.tasks.trackerFor(p)) {
      notes.push(`Linear starts once ${p.linear.apiKeyEnv} is set: save it under Credentials in Masna's Settings, or in ${envFilePath(service.cfg.home)}. No restart needed.`);
    }
    if (p.board && r.changed.includes('board') && service.tasks && !service.tasks.trackerFor(p)) {
      notes.push(`The GitHub board starts once ${p.board.tokenEnv} is set: save it under Credentials in Masna's Settings, or in ${envFilePath(service.cfg.home)}. No restart needed.`);
    }
    if (imageBefore !== JSON.stringify([p.agent?.stack, p.agent?.baseImage, p.agent?.image])) notes.push('Build the new agent image next: Home has a button for it, or run masna agent build-image.');
    void service.poll([p.id]).then(() => service.drain());
    return this.done(ok({ note: notes.join(' ') }));
  }

  private individualOnly(): (ActionResult & { title: string }) | null {
    return this.d.service.cfg.deployment === 'individual' ? null : fail(403, 'Not allowed', 'A team deployment changes its settings in masna.yml and its environment.');
  }

  async useExistingApp(appId: unknown, keyFile: unknown): Promise<ActionResult> {
    const no = this.individualOnly();
    if (no) return no;
    const r = await new FactorySettings(this.d.service).useExistingApp(appId, keyFile);
    if ('error' in r) return fail(400, 'Not connected', r.error);
    await this.recordAll('github_app.connected', { app: r.app.slug, appId: r.app.appId });
    return this.done(ok({ note: `Connected ${r.app.slug}. Install it on each account or organisation whose repos Masna works on.` }));
  }

  async disconnectApp(): Promise<ActionResult> {
    const no = this.individualOnly();
    if (no) return no;
    const r = new FactorySettings(this.d.service).disconnect();
    if ('error' in r) return fail(409, 'Not disconnected', r.error);
    await this.recordAll('github_app.disconnected', {});
    return this.done(ok({ note: 'Masna uses each project’s tokens again. The App and its key file are still there if you reconnect it.' }));
  }

  async addProject(id: unknown, repo: unknown): Promise<ActionResult> {
    const no = this.individualOnly();
    if (no) return no;
    const r = new FactorySettings(this.d.service).addProject(id, repo);
    if ('error' in r) return fail(400, 'Not added', r.error);
    await this.d.service.ledger.recordEvent(r.project.id, 'config.project_added', { repo: r.project.repo, by: this.d.actor ?? 'dashboard' });
    void this.d.service.poll([r.project.id]).then(() => this.d.service.drain());
    return this.done(ok({ note: `Added ${r.project.id} in observe mode: Masna reads its PRs and records what it would do, writing nothing to GitHub. Change that on its Settings page.` }));
  }

  setupWork(): SetupWorkView {
    return this.setup.view();
  }

  /** Builds the agents' images in the background; pressing it again joins the build that runs. */
  buildAgentImage(): ActionResult {
    const no = this.individualOnly();
    if (no) return no;
    void this.setup.startBuild();
    return ok();
  }

  /** Signing in to Claude in the agents' image: start it, type the code from the browser, or stop it. */
  claudeSignIn(step: 'start' | 'code' | 'cancel', code?: unknown): ActionResult {
    const no = this.individualOnly();
    if (no) return no;
    const { signIn } = this.setup;
    if (step === 'start') {
      // Say so now, not after the person has signed in.
      const refused = this.setup.nameRefusal(TOKEN_NAME);
      if (refused) return fail(refused.status, 'Not started', refused.error);
    }
    if (step === 'code') {
      const error = signIn.code(code);
      if (error) return fail(400, 'Not sent', error);
    } else signIn[step]();
    return ok();
  }

  /** Stores a key Masna asks for in .env. The value is never answered, recorded or logged. */
  async saveKey(name: unknown, value: unknown): Promise<ActionResult> {
    const no = this.individualOnly();
    if (no) return no;
    const refused = await this.setup.saveKey(name, value, this.d.actor ?? 'dashboard');
    if (refused) return fail(refused.status, 'Not saved', refused.error);
    void this.d.service.poll().then(() => this.d.service.drain());
    return this.done(ok({ note: `Saved ${String(name)}. Masna uses it from now on.` }));
  }

  async policyFile(project: string): Promise<ActionResult | PolicyFileView> {
    const no = this.individualOnly();
    if (no) return no;
    const v = await this.setup.policyFile(project);
    return 'state' in v ? v : fail(v.status, 'Could not look', v.error);
  }

  /** Opens a pull request that tells Masna how to install and test the project. A person merges it on GitHub. */
  async repoFile(project: string, file: RepoFileId): Promise<ActionResult | RepoFileView> {
    const no = this.individualOnly();
    if (no) return no;
    const v = await this.setup.repoFile(project, file);
    return 'state' in v ? v : fail(v.status, 'Could not look', v.error);
  }

  async saveRepoFile(project: string, file: unknown, text: unknown, blob: unknown, title: unknown): Promise<ActionResult & { pr?: number; url?: string }> {
    const no = this.individualOnly();
    if (no) return no;
    if (!isRepoFile(file)) return fail(400, 'Bad request', 'No such file.');
    const r = await this.setup.saveRepoFile(project, file, text, blob, title, this.d.actor ?? 'dashboard');
    if ('error' in r) return fail(r.status, 'Not saved', r.error);
    return { ...this.done(ok({ note: r.opened ? `Opened #${r.pr}. Merge it on GitHub.` : `Added to #${r.pr}.` })), pr: r.pr, url: r.url };
  }

  async openPolicyPr(project: unknown, install: unknown, test: unknown): Promise<ActionResult> {
    const no = this.individualOnly();
    if (no) return no;
    const r = await this.setup.openPolicyPr(project, install, test, this.d.actor ?? 'dashboard');
    if ('error' in r) return fail(r.status, 'Not opened', r.error);
    return this.done(ok({ note: r.pr ? `Opened #${r.pr}. Merge it on GitHub.` : 'The repo already says how to test it.' }));
  }

  /** Only while nobody is known: it can never change who an approval is signed as. */
  async setApprover(email: unknown): Promise<ActionResult> {
    const no = this.individualOnly();
    if (no) return no;
    if (this.d.actor) return fail(409, 'Not changed', `Plans are already approved as ${this.d.actor}. Change MASNA_USER or your git email to change that.`);
    const r = await this.setup.saveApprover(email);
    if ('error' in r) return fail(r.status, 'Not saved', r.error);
    this.d.actor = r.actor;
    return this.done(ok({ note: `You approve plans as ${r.actor}.` }));
  }

  async setWorkers(patch: unknown): Promise<ActionResult> {
    const no = this.individualOnly();
    if (no) return no;
    const { service } = this.d;
    const unread = service.reloadConfig();
    if (unread) return fail(409, 'Not saved', unread);
    const r = parseWorkerPatch(service.workers, patch);
    if ('error' in r) return fail(400, 'Not saved', r.error);
    service.cfg.workers = { ...r.next };
    saveConfig(service.cfg);
    service.setWorkers(r.next);
    await this.recordAll('config.workers_changed', { ...r.next });
    return this.done(ok({ note: `Now ${r.next.jobs} job${r.next.jobs === 1 ? '' : 's'} and ${r.next.agents} agent${r.next.agents === 1 ? '' : 's'} at once; each agent gets ${r.next.containerCpus} CPUs and ${r.next.containerMemoryGb} GB. Running work finishes first.` }));
  }

  /** The weekly rebuild of the agent images, on or off. */
  async setAgentUpdates(on: boolean): Promise<ActionResult> {
    const no = this.individualOnly();
    if (no) return no;
    const { service } = this.d;
    const unread = service.reloadConfig();
    if (unread) return fail(409, 'Not saved', unread);
    service.cfg.agentUpdates = on;
    saveConfig(service.cfg);
    await this.recordAll('config.agent_updates', { on });
    return this.done(ok({ note: on ? 'Agent tools update weekly.' : 'Agent tools stay as they are until you build the image again.' }));
  }

  private async recordAll(type: string, payload: unknown): Promise<void> {
    for (const p of this.d.service.cfg.projects) await this.d.service.ledger.recordEvent(p.id, type, { ...(payload as object), by: this.d.actor ?? 'dashboard' });
  }

  async createTask(project: string, title: string, body: string, testFirst = '', planMode = ''): Promise<ActionResult> {
    const { service } = this.d;
    const tasks = service.tasks;
    const p = service.cfg.projects.filter((x) => x.pipeline).find((x) => x.id === project);
    const t = title.trim().slice(0, 200);
    if (!tasks || !p) return fail(400, 'Bad request', 'Pick a project that has the pipeline on.');
    if (!t) return fail(400, 'Bad request', 'Write a title for the task.');
    const wf = workflowOf(p);
    if (!wf.settings.buildTasks) return fail(409, 'Not created', `${p.id} runs the ${PRESET_INFO[wf.preset].name} workflow, which does not build tasks.`);
    let own: typeof wf;
    try {
      own = withPlanMode(withTestFirst(wf, testFirst), planMode);
    } catch (e) {
      return fail(400, 'Not created', (e as Error).message);
    }
    const task = await tasks.store.create({ project: p.id, source: 'dashboard', title: t, body: body.slice(0, 20000), workflow: own });
    await service.ledger.enqueue(p.id, task.id, 'task', 'dashboard: new task');
    void service.drain();
    return this.done(ok({ id: task.id, num: task.num }));
  }

  async taskAction(id: number, action: TaskActionName, planHash: string, notes: string, keepStatus = false): Promise<ActionResult> {
    const { service, actor } = this.d;
    const tasks = service.tasks;
    const task = tasks ? await tasks.store.get(id) : null;
    if (!tasks || !task) return fail(404, 'Not found', 'No such task.');
    if (action === 'pause' || action === 'resume') {
      const r = await tasks.pipeline[action](id, actor ?? 'dashboard');
      if (!r.ok) return fail(r.status, 'Not done', r.reason);
    } else if (action === 'back-to-plan') {
      const r = await tasks.pipeline.backToPlan(id, actor ?? 'dashboard');
      if (!r.ok) return fail(r.status, 'Not done', r.reason);
    } else if (action === 'accept') {
      if (service.cfg.deployment === 'team') return fail(403, 'Not done', 'The team dashboard cannot tell who you are yet, so it cannot take this from you.');
      if (!actor) return fail(403, 'Who are you?', 'Set MASNA_USER to your email (or set git user.email) and restart Masna to do this here.');
      const r = await tasks.pipeline.accept(id, { email: actor });
      if (!r.ok) return fail(r.status, 'Not done', r.reason);
    } else if (action !== 'retry' && action !== 'cancel') {
      if (service.cfg.deployment === 'team') {
        return fail(403, 'Approve where the task lives', 'The team dashboard cannot tell who you are yet, so plans are approved on the Linear issue (/approve or the Approved status) or by moving the board card to Approved.');
      }
      if (!actor) return fail(403, 'Who are you?', 'Set MASNA_USER to your email (or set git user.email) and restart Masna to approve here.');
      // Approving binds to the hash of the plan the person read.
      const who = { email: actor };
      const r = action === 'approve' ? await tasks.pipeline.approve(id, who, planHash)
        : action === 'revise' ? await tasks.pipeline.revise(id, notes.trim(), who, planHash)
        : action === 'tests-approve' ? await tasks.pipeline.approveTests(id, who, notes)
        : await tasks.pipeline.reviseTests(id, notes, who);
      if (!r.ok) return fail(403, 'Not allowed', `${actor} cannot do that: ${r.reason}.`);
    } else if (action === 'retry') await tasks.pipeline.retry(id, actor ?? 'dashboard');
    else await tasks.pipeline.cancel(id, actor ?? 'dashboard', { keepStatus });
    void service.drain();
    return this.done(ok({ id }));
  }

  /** Approving a prepared step pushes to the task's branch, so it needs one known person, as approving a plan does. */
  async taskStep(id: number, index: number, what: 'approve' | 'redo' | 'done', hash: string, note: string): Promise<ActionResult> {
    const { service, actor } = this.d;
    const tasks = service.tasks;
    if (!tasks) return fail(404, 'Not found', 'No such task.');
    if (service.cfg.deployment === 'team') return fail(403, 'Not done', 'The team dashboard cannot tell who you are yet, so it cannot take this from you.');
    if (!actor) return fail(403, 'Who are you?', 'Set MASNA_USER to your email (or set git user.email) and restart Masna to do this here.');
    const r = await tasks.pipeline.manualStep(id, index, what, { email: actor }, { hash, note });
    if (!r.ok) return fail(r.status, 'Not done', r.reason);
    void service.drain();
    return this.done(ok({ id }));
  }

  /**
   * Asking an agent to fix findings, sending the pull request back with a note, giving a stuck task
   * a hint, and setting a finding aside or bringing it back. The first three make an agent write code
   * and push to the task's branch, so they need what approving a plan needs: one known person.
   */
  async memoryAsk(project: string, change: unknown, action: unknown): Promise<ActionResult> {
    const { service, actor } = this.d;
    const title = 'Not changed';
    if (!service.tasks || !service.project(project)) return fail(404, 'Not found', 'No such project.');
    if (service.cfg.deployment === 'team') return fail(403, title, 'The team dashboard cannot tell who you are yet, so it cannot take this from you.');
    if (!actor) return fail(403, 'Who are you?', 'Set MASNA_USER to your email (or set git user.email) and restart Masna to do this here.');
    if (action !== 'undo' && action !== 'keep' && action !== 'add' && action !== 'dismiss') return fail(400, title, 'Say undo, keep, add or dismiss.');
    if (!(await service.tasks.pipeline.memoryAct(project, String(change), action))) return fail(409, title, 'That note has changed. Reload and try again.');
    return this.done(ok({}));
  }

  async taskAsk(id: number, what: TaskAskName, body: { keys?: unknown; key?: unknown; note?: unknown; rounds?: unknown; stop?: unknown }): Promise<ActionResult> {
    const { service, actor } = this.d;
    const tasks = service.tasks;
    const task = tasks ? await tasks.store.get(id) : null;
    if (!tasks || !task) return fail(404, 'Not found', 'No such task.');
    const title = what === 'dismiss' || what === 'restore' ? 'Not changed' : 'Not started';
    if (service.cfg.deployment === 'team') return fail(403, title, 'The team dashboard cannot tell who you are yet, so it cannot take this from you.');
    if (!actor) return fail(403, 'Who are you?', 'Set MASNA_USER to your email (or set git user.email) and restart Masna to do this here.');
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    const who = { email: actor };
    if (what === 'note') {
      const sent = await tasks.pipeline.note(id, who, text(body.note), body.stop === true);
      return sent.ok ? this.done(ok({ id, heard: sent.heard })) : fail(sent.status, 'Not sent', sent.reason);
    }
    if (what === 'follow-up') {
      const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === 'string').slice(0, 50) : [];
      const all = await tasks.store.allFindings(task);
      const picked = [...new Set(keys)].map((k) => all.find((f) => findingKey(f) === k));
      if (!picked.length) return fail(400, 'Not created', 'Pick a finding first.');
      if (picked.some((f) => !f)) return fail(409, 'Not created', 'The findings changed since you opened the page. Reload and pick again.');
      const next = followUpTask(task, picked as Finding[]);
      return this.createTask(task.project, next.title, next.body);
    }
    let r;
    if (what === 'fix') {
      const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === 'string').slice(0, 50) : [];
      if (!keys.length) return fail(400, title, 'Pick a finding first.');
      r = await tasks.pipeline.askFix(id, who, { keys });
    } else if (what === 'send-back') {
      if (!text(body.note).trim()) return fail(400, title, 'Write what should change first.');
      r = await tasks.pipeline.askFix(id, who, { note: text(body.note) });
    } else if (what === 'hint') r = await tasks.pipeline.hint(id, who, text(body.note), Number(body.rounds) || 1);
    else r = await tasks.pipeline.dismissFinding(id, actor, text(body.key), what === 'dismiss');
    if (!r.ok) return fail(r.status, title, r.reason);
    void service.drain();
    return this.done(ok({ id }));
  }
}
