// Post-merge watch: after a judged PR merges into the default branch, watch the CI on its merge commit.
// When the merge broke a check that passed on the commit before it, and the failure is confirmed, undo it:
// on its own only for the factory's own clear-cut merges, otherwise by handing people a ready revert.
//
// Each call to step() does one small piece of work and says when to look again, so the durable job
// queue drives it and a restart resumes from the stored status.

import path from 'node:path';
import { enforceSettings, type FactoryConfig, type ProjectConfig } from '../config.ts';
import type { EnforceState } from '../enforce/state.ts';
import type { Workspace } from '../git/workspace.ts';
import type { EnforceClient, PullInfo } from '../hosts/github-enforce.ts';
import type { Ledger } from '../ledger.ts';
import type { Tier } from '../types.ts';
import { blame, checkOn, watchedNames, type CheckResultOn } from './blame.ts';
import type { MergeWatch, RevertStore, WatchStatus } from './store.ts';

const MIN = 60_000;
const WAIT_CHECKS = 2 * MIN;
const WAIT_RERUN = 3 * MIN;
const WAIT_NEXT = 5 * MIN;
const WAIT_REVERT = 5 * MIN;
const WAIT_SLOW = 10 * MIN;
const OPEN_STATUSES: WatchStatus[] = ['watching', 'rerun_requested', 'reverting', 'revert_open'];
/** How long a revert the factory may merge itself waits for its own CI before it is handed to people. */
export const REVERT_CI_WAIT_MS = 2 * 60 * MIN;
/** How far back a merge-queue merge looks for the commit its group was built on. */
const QUEUE_LOOKBACK = 10;

export interface RevertDeps {
  store: RevertStore;
  ledger: Ledger;
  state: EnforceState;
  cfg: FactoryConfig;
  clientFor: (p: ProjectConfig) => EnforceClient;
  workspace: Pick<Workspace, 'revert'>;
  /** Comment on the factory task's Linear issue, when the PR came from one; never throws. */
  tellTask: (p: ProjectConfig, pr: number, text: string) => Promise<void>;
  enqueueGate: (p: ProjectConfig, pr: number) => Promise<void>;
  /** The risk tier of the PR's last gate decision (tests replace it). */
  tierOf?: (p: ProjectConfig, pr: number) => Promise<Tier | undefined>;
  log: (m: string) => void;
  now?: () => number;
}

const short = (sha: string) => sha.slice(0, 8);
const runLink = (url: string | null) => (url ? ` ([the failing run](${url}))` : '');

export class RevertWatcher {
  private d: RevertDeps;

  constructor(d: RevertDeps) {
    this.d = d;
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private async tierOf(p: ProjectConfig, pr: number): Promise<Tier | undefined> {
    if (this.d.tierOf) return this.d.tierOf(p, pr);
    return (await this.d.ledger.decisionHistory(p.id, pr)).at(-1)?.finalTier;
  }

  /** Updates the watch, and records a ledger event whenever its status changes. */
  private async set(w: MergeWatch, patch: Partial<MergeWatch>): Promise<MergeWatch> {
    await this.d.store.update(w.project, w.pr, patch);
    const next = { ...w, ...patch };
    if (patch.status && patch.status !== w.status) {
      await this.d.ledger.recordEvent(w.project, `revert.${patch.status}`, { pr: w.pr, check: next.check, revert_pr: next.revertPr, reason: next.reason });
      this.d.log(`${w.project} #${w.pr}: post-merge watch ${patch.status}${next.reason ? ` (${next.reason})` : ''}`);
    }
    return next;
  }

  private async checkAt(client: EnforceClient, sha: string, name: string): Promise<CheckResultOn> {
    return checkOn(name, await client.checkRuns(sha), await client.statuses(sha));
  }

  /** True when the check passes on the tip of the default branch again (someone fixed forward). */
  private async fixedForward(client: EnforceClient, w: MergeWatch, defaultBranch: string): Promise<boolean> {
    if (!w.check) return false;
    const tip = await client.branchTip(defaultBranch);
    if (tip === w.mergeSha) return false;
    return (await this.checkAt(client, tip, w.check)).state === 'success';
  }

  async start(p: ProjectConfig, pr: number, defaultBranch: string): Promise<boolean> {
    const s = enforceSettings(p);
    if (s.revert === 'off') return false;
    if (await this.d.store.get(p.id, pr)) return false;
    if (await this.d.store.byRevertPr(p.id, pr)) return false; // never revert a revert
    const client = this.d.clientFor(p);
    const info = await client.pullInfo(pr);
    if (info.state !== 'merged' || !info.mergeSha || !info.mergedAt) return false;
    // A merge from before the watch window (an old PR seen for the first time) is not watched.
    if (this.now() - Date.parse(info.mergedAt) > s.revertWatchHours * 60 * MIN) return false;
    if (/^Revert "/.test(info.title)) return false;
    // Only merges into the default branch (the merge commit must be on it).
    const parents = await client.commitParents(info.mergeSha);
    if (!parents.length) return false;
    let before = parents[0];
    // A rebase merge put several commits on the branch: walk back over the ones that belong to this PR.
    if (parents.length === 1 && info.commits > 1) {
      for (let i = 1; i < info.commits; i++) {
        if (!(await client.prsForCommit(before)).includes(pr)) break;
        const up = await client.commitParents(before);
        if (!up.length) break;
        before = up[0];
      }
    }
    const auto = (await this.d.state.autoMerged(p.id)).has(pr);
    const started = await this.d.store.start({ project: p.id, pr, title: info.title, mergeSha: info.mergeSha, beforeSha: before, mergedAt: info.mergedAt, auto });
    if (started) await this.d.ledger.recordEvent(p.id, 'revert.watching', { pr, merge: info.mergeSha, before, auto, branch: defaultBranch });
    return started;
  }

  async step(p: ProjectConfig, pr: number, defaultBranch: string): Promise<number | null> {
    const w = await this.d.store.get(p.id, pr);
    if (!w) return null;
    if (enforceSettings(p).revert === 'off' && OPEN_STATUSES.includes(w.status)) {
      await this.stop(w, 'the post-merge watch was turned off (enforce.revert: off)');
      return null;
    }
    if (w.status === 'watching') return this.watching(p, w, defaultBranch);
    if (w.status === 'reverting') return this.act(p, w, defaultBranch, 'it was confirmed earlier');
    if (w.status === 'rerun_requested') return this.rerunRequested(p, w, defaultBranch);
    if (w.status === 'revert_open') return this.revertOpen(p, w, defaultBranch);
    return null;
  }

  /** Ends a watch without acting; an open revert is left to people. */
  async stop(w: MergeWatch, reason: string): Promise<void> {
    await this.set(w, { status: 'skipped', autoMerge: false, reason });
  }

  private pastWindow(p: ProjectConfig, w: MergeWatch): boolean {
    return this.now() > Date.parse(w.mergedAt) + enforceSettings(p).revertWatchHours * 60 * MIN;
  }

  /** The window closed before anything was confirmed. */
  private async windowClosed(p: ProjectConfig, w: MergeWatch): Promise<null> {
    if (!w.check) {
      await this.set(w, { status: 'skipped', reason: 'the checks did not finish inside the watch window' });
      return null;
    }
    await this.set(w, { status: 'unconfirmed', reason: `${w.check} failed once after the merge and was never confirmed` });
    if (p.mode !== 'observe') {
      await this.d.clientFor(p).comment(
        w.pr,
        `After this PR was merged, \`${w.check}\` failed on the merge commit ${short(w.mergeSha)}${runLink(w.runUrl)}, and it had passed on the commit before. ` +
          'The software factory could not confirm the failure (no re-run, and no later commit ran the check), so it is not reverting anything. Please take a look.',
      );
    }
    return null;
  }

  private async watching(p: ProjectConfig, w: MergeWatch, defaultBranch: string): Promise<number | null> {
    if (w.check && w.confirmBy === 'next') return this.confirmOnNext(p, w, defaultBranch);
    const client = this.d.clientFor(p);
    const merge = { runs: await client.checkRuns(w.mergeSha), statuses: await client.statuses(w.mergeSha) };
    const names = watchedNames(enforceSettings(p).ciChecks, merge.runs, merge.statuses);
    let before = { runs: await client.checkRuns(w.beforeSha), statuses: await client.statuses(w.beforeSha) };
    let v = blame(names, merge, before);

    if (v.verdict === 'cannot_tell' && (await client.branchRules(defaultBranch)).mergeQueue) {
      // A merge queue runs CI on the group head only: look further back for the commit the group was built on.
      const found = await this.queueBase(client, w, names, merge);
      if (found) {
        w = await this.set(w, { beforeSha: found.before, groupPrs: found.group });
        before = found.results;
        v = blame(names, merge, before);
      }
    }

    if (v.verdict === 'clean') {
      await this.set(w, { status: 'clean', reason: null });
      return null;
    }
    if (v.verdict === 'cannot_tell') {
      const name = names.find((n) => checkOn(n, merge.runs, merge.statuses).state === 'failure') ?? 'the check';
      await this.set(w, { status: 'skipped', reason: `no result for ${name} before the merge, so the factory cannot tell whether the merge broke it` });
      return null;
    }
    if (v.verdict === 'pending') {
      if (this.pastWindow(p, w)) return this.windowClosed(p, w);
      // CI that has not reported for an hour is probably not coming soon: look less often.
      return this.now() - Date.parse(w.mergedAt) > 60 * MIN ? WAIT_SLOW : WAIT_CHECKS;
    }

    // Failing: the merge broke `check`. Confirm it before acting.
    const failedRunId = Math.max(0, ...merge.runs.filter((r) => r.name === v.check).map((r) => r.id ?? 0));
    if (!w.check) w = await this.set(w, { check: v.check!, runUrl: v.url ?? null, failedRunId });
    if (v.actionsRunId && w.confirmBy !== 'next' && p.mode !== 'observe') {
      if (await client.rerunFailedJobs(v.actionsRunId)) {
        await this.set(w, { status: 'rerun_requested', confirmBy: 'rerun', failedRunId, reason: null });
        return WAIT_RERUN;
      }
      w = await this.set(w, { confirmBy: 'next', reason: 'no permission to re-run (actions: write): confirming on the next commit' });
    }
    return this.confirmOnNext(p, w, defaultBranch);
  }

  /** For other CI (or no re-run allowed): the same check must also fail on the next commit on the branch. */
  private async confirmOnNext(p: ProjectConfig, w: MergeWatch, defaultBranch: string): Promise<number | null> {
    const client = this.d.clientFor(p);
    const child = await client.firstParentChild(defaultBranch, w.mergeSha);
    const r = child ? await this.checkAt(client, child, w.check!) : null;
    if (r?.state === 'failure') return this.act(p, w, defaultBranch, `it failed again on the next commit ${short(child!)}`);
    if (r?.state === 'success') {
      await this.set(w, { status: 'clean', reason: `${w.check} passed on the next commit ${short(child!)}` });
      return null;
    }
    if (this.pastWindow(p, w)) return this.windowClosed(p, w);
    return WAIT_NEXT;
  }

  private async rerunRequested(p: ProjectConfig, w: MergeWatch, defaultBranch: string): Promise<number | null> {
    const client = this.d.clientFor(p);
    const fresh = (await client.checkRuns(w.mergeSha)).filter((r) => r.name === w.check && (r.id ?? 0) > (w.failedRunId ?? 0));
    const r = checkOn(w.check!, fresh, []);
    if (r.state === 'failure') return this.act(p, w, defaultBranch, 'it failed again when re-run');
    if (r.state === 'success') {
      await this.set(w, { status: 'clean', reason: `flaky: ${w.check} passed on re-run` });
      return null;
    }
    if (r.state === 'none' && fresh.length) {
      // The re-run was cancelled: confirm on the next commit instead.
      await this.set(w, { status: 'watching', confirmBy: 'next' });
      return WAIT_NEXT;
    }
    if (this.pastWindow(p, w)) return this.windowClosed(p, w);
    return WAIT_RERUN;
  }

  /** Walks first parents back from the merge to the commit the merge-queue group was built on. */
  private async queueBase(
    client: EnforceClient,
    w: MergeWatch,
    names: string[],
    merge: { runs: any[]; statuses: any[] },
  ): Promise<{ before: string; group: number[]; results: { runs: any[]; statuses: any[] } } | null> {
    const name = names.find((n) => checkOn(n, merge.runs, merge.statuses).state === 'failure');
    if (!name) return null;
    const group = new Set<number>([w.pr, ...(await client.prsForCommit(w.mergeSha))]);
    let sha = w.beforeSha;
    for (let i = 0; i < QUEUE_LOOKBACK && sha; i++) {
      const results = { runs: await client.checkRuns(sha), statuses: await client.statuses(sha) };
      const r = checkOn(name, results.runs, results.statuses);
      if (r.state === 'success') return { before: sha, group: [...group], results };
      if (r.state !== 'none') return null;
      for (const n of await client.prsForCommit(sha)) group.add(n);
      sha = (await client.commitParents(sha))[0];
    }
    return null;
  }

  /** People to ask: the PR's author and whoever merged it, when they are people (never the factory itself). */
  private async people(client: EnforceClient, info: PullInfo): Promise<string[]> {
    const me = await client.login();
    const out: string[] = [];
    if (info.author && !info.authorIsBot && info.author !== me) out.push(info.author);
    if (info.mergedBy && info.mergedBy !== me && !/\[bot\]$/.test(info.mergedBy) && !out.includes(info.mergedBy)) out.push(info.mergedBy);
    return out;
  }

  /** The failure is confirmed: undo the merge, as far as this project and this merge allow. */
  private async act(p: ProjectConfig, w: MergeWatch, defaultBranch: string, confirmed: string): Promise<number | null> {
    const client = this.d.clientFor(p);
    const s = enforceSettings(p);
    // One job acts on a watch: the first to move it to `reverting` does, a second one stops here.
    if (w.status !== 'reverting') {
      if (!(await this.d.store.claim(p.id, w.pr, w.status, 'reverting'))) return null;
      w = { ...w, status: 'reverting' };
    }
    if (await this.fixedForward(client, w, defaultBranch)) {
      await this.set(w, { status: 'skipped', reason: `fixed forward: ${w.check} passes on ${defaultBranch} again` });
      return null;
    }
    const what = `After this PR was merged, \`${w.check}\` failed on ${defaultBranch} at ${short(w.mergeSha)}${runLink(w.runUrl)}. It had passed on the commit before the merge (${short(w.beforeSha)}), and ${confirmed}.`;

    if (p.mode === 'observe') {
      await this.d.ledger.recordEvent(p.id, 'revert.would_revert', { pr: w.pr, check: w.check, merge: w.mergeSha, before: w.beforeSha });
      await this.set(w, { status: 'reported', reason: `observe mode: would have reverted (${w.check} broke ${defaultBranch})` });
      return null;
    }

    // Stop more PRs of this tier from merging on their own on top of a broken branch.
    const group = w.groupPrs && w.groupPrs.length > 1 ? w.groupPrs : [w.pr];
    for (const n of group) {
      const tier = await this.tierOf(p, n);
      if (tier) await this.d.state.dropBack(p.id, tier, `${w.check} broke ${defaultBranch} after PR #${w.pr} merged`, n);
    }

    if (group.length > 1) {
      const list = group.map((n) => `#${n}`).join(', ');
      const text = `${what.replace('this PR was merged', 'the merge queue landed ' + list)} The queue landed these PRs together, so the failure cannot be pinned on one of them: the software factory is not reverting anything. Please find the cause.`;
      for (const n of group) await client.comment(n, text);
      await this.set(w, { status: 'reported', reason: `merge group of ${list}: cannot blame one PR` });
      return null;
    }

    const info = await client.pullInfo(w.pr);
    const people = await this.people(client, info);
    const mention = people.map((u) => `@${u}`).join(' ');

    if (p.mode === 'advisory') {
      await client.comment(w.pr, `${what} The software factory advises reverting this PR.${mention ? ` ${mention}` : ''}`);
      await this.d.tellTask(p, w.pr, `${what} A revert is advised.`);
      await this.set(w, { status: 'reported', reason: `advisory: revert advised (${w.check} broke ${defaultBranch})` });
      return null;
    }

    const branch = `factory/revert-${w.pr}`;
    // A retry after a failure further down keeps the commit already pushed (and the PR already opened).
    if (!w.revertSha) {
      const made = await this.d.workspace.revert({
        apiUrl: p.apiUrl, repo: p.repo, dir: path.join(this.d.cfg.home, 'projects', p.id, 'reverts', String(w.pr)),
        token: await client.gitToken(), base: defaultBranch, from: w.beforeSha, to: w.mergeSha, branch,
      });
      if (!made.ok) {
        await client.comment(w.pr, `${what} The software factory tried to revert it, but ${made.reason}: a person needs to undo this.${mention ? ` ${mention}` : ''}`);
        await this.d.tellTask(p, w.pr, `${what} The revert ${made.reason}; a person needs to undo it.`);
        await this.set(w, { status: 'reported', reason: made.reason });
        return null;
      }
      w = await this.set(w, { revertSha: made.sha });
    }

    const killed = (await this.d.state.killed(p.id)).on;
    // Clear-cut only when a re-run confirmed the failure (the spec: no re-run possible is not clear-cut).
    const autoMerge = w.auto && s.revert === 'auto' && !killed && w.confirmBy === 'rerun';
    const body = [
      `This reverts #${w.pr}.`,
      '',
      `\`${w.check}\` failed on ${defaultBranch} after #${w.pr} was merged${runLink(w.runUrl)}: it passed on ${short(w.beforeSha)} (before the merge) and failed on ${short(w.mergeSha)} (the merge), and ${confirmed}.`,
      '',
      autoMerge
        ? 'The software factory merged #' + w.pr + ' on its own, so it will merge this revert on its own once the required checks pass. A person can merge or close it first.'
        : 'A person merged #' + w.pr + ' (or the project asks people to decide), so this revert waits for a person.',
    ].join('\n');
    const title = `Revert "${w.title}"`;
    const opened =
      (await client.openPrFor(branch)) ??
      (await client.openPullRequest({ head: branch, base: defaultBranch, title: title.length > 256 ? `${title.slice(0, 254)}…"` : title, body }));
    await client.requestReviewers(opened.number, people);
    await client.comment(w.pr, `${what} The software factory opened a revert: #${opened.number}${autoMerge ? ', which it will merge once its checks pass' : ', for a person to merge'}.${mention ? ` ${mention}` : ''}`);
    await this.d.tellTask(p, w.pr, `${what} Revert opened: ${opened.url}`);
    await this.set(w, { status: 'revert_open', revertPr: opened.number, autoMerge, revertOpenedAt: this.iso(), reason: null });
    await this.d.enqueueGate(p, opened.number);
    return WAIT_REVERT;
  }

  private async revertOpen(p: ProjectConfig, w: MergeWatch, defaultBranch: string): Promise<number | null> {
    const client = this.d.clientFor(p);
    const r = await client.pullInfo(w.revertPr!);
    if (r.state === 'merged') {
      await this.set(w, { status: 'reverted', reason: null });
      await this.d.tellTask(p, w.pr, `The revert #${w.revertPr} was merged: ${defaultBranch} no longer has #${w.pr}.`);
      return null;
    }
    if (r.state === 'closed') {
      await this.set(w, { status: 'skipped', reason: `the revert #${w.revertPr} was closed by a person` });
      return null;
    }
    if (await this.fixedForward(client, w, defaultBranch)) {
      await client.comment(w.revertPr!, `\`${w.check}\` passes on ${defaultBranch} again (someone fixed it forward), so this revert is no longer needed. Closing it.`);
      await client.closePullRequest(w.revertPr!);
      await this.set(w, { status: 'skipped', reason: `fixed forward: ${w.check} passes on ${defaultBranch} again` });
      return null;
    }
    if (w.autoMerge && w.revertOpenedAt && this.now() - Date.parse(w.revertOpenedAt) > REVERT_CI_WAIT_MS) {
      await this.set(w, { autoMerge: false });
      await client.comment(w.revertPr!, 'This revert\'s required checks have not passed within 2 hours, so the software factory will not merge it on its own. A person needs to decide.');
      await this.d.enqueueGate(p, w.revertPr!);
    }
    return WAIT_REVERT;
  }

  /** For the enforcer: an open factory revert that may merge on its own, at the head the factory pushed, while the branch is still broken. */
  async verifiedRevert(p: ProjectConfig, pr: number, headSha: string, defaultBranch: string): Promise<boolean> {
    const w = await this.d.store.byRevertPr(p.id, pr);
    if (!w || w.status !== 'revert_open' || !w.autoMerge || !w.revertSha) return false;
    const client = this.d.clientFor(p);
    // The factory's own update of the branch from the default branch (strict branch rules) keeps it verified.
    if (w.revertSha !== headSha && !(await client.baseOnlyUpdate(w.revertSha, headSha, defaultBranch))) return false;
    return !(await this.fixedForward(client, w, defaultBranch));
  }

  /** For the enforcer: a revert the factory opened that may not merge on its own. It always waits for a person. */
  async heldRevert(p: ProjectConfig, pr: number, headSha: string, defaultBranch: string): Promise<boolean> {
    if (!(await this.d.store.byRevertPr(p.id, pr))) return false;
    return !(await this.verifiedRevert(p, pr, headSha, defaultBranch));
  }
}
