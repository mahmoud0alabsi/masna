// Deleting a PR's branch after it merges. The project turns it on or off (delete_branch), and each PR
// can override that from its page. It runs from the outcome job, which every merge reaches (Masna
// merging, the merge queue, GitHub auto-merge, a person on GitHub), and only deletes when nothing
// else needs the branch: never a fork's branch, a protected branch, the default branch, a branch
// another open PR uses as its head, or one that moved after the merge. PRs stacked on the branch are
// first moved onto the merged PR's base, as GitHub does when it deletes a branch itself.

import type { ProjectConfig } from '../config.ts';
import type { Ledger } from '../ledger.ts';
import type { EnforceClient } from '../hosts/github-enforce.ts';
import type { EnforceState } from './state.ts';

/** A PR's own choice; none means it follows the project. */
export type BranchChoice = 'keep' | 'delete';

export interface BranchResult {
  status: 'deleted' | 'kept' | 'gone' | 'failed' | 'restored';
  branch: string;
  /** The branch's last commit, so it can be put back. */
  sha?: string;
  /** Why it was kept or failed, in words for the PR page. */
  reason?: string;
  /** Kept for good (a fork, a protected or the default branch): trying again cannot delete it. */
  final?: boolean;
  /** Open PRs moved onto the merged PR's base before the delete. */
  retargeted?: number[];
  by: 'masna' | string;
  at: string;
}

const choiceKey = (project: string, pr: number) => `enforce:branch:${project}:${pr}`;
const resultKey = (project: string, pr: number) => `enforce:branch-result:${project}:${pr}`;

export async function branchChoice(state: EnforceState, project: string, pr: number): Promise<BranchChoice | null> {
  const v = await state.cursor(choiceKey(project, pr));
  return v === 'keep' || v === 'delete' ? v : null;
}

export async function setBranchChoice(state: EnforceState, project: string, pr: number, choice: BranchChoice | null): Promise<void> {
  await state.setCursor(choiceKey(project, pr), choice);
}

export async function branchResult(state: EnforceState, project: string, pr: number): Promise<BranchResult | null> {
  const v = await state.cursor(resultKey(project, pr));
  return v ? (JSON.parse(v) as BranchResult) : null;
}

/** Whether this PR's branch goes after the merge: its own choice, else the project's setting. */
export function deletesAfterMerge(p: Pick<ProjectConfig, 'deleteBranch'>, choice: BranchChoice | null): boolean {
  return choice ? choice === 'delete' : Boolean(p.deleteBranch);
}

export interface CleanupDeps {
  /** Called only when GitHub is needed, so a project without a write identity still records choices. */
  client: () => EnforceClient;
  state: EnforceState;
  ledger: Ledger;
  now?: () => Date;
}

/**
 * After a merge: deletes the branch when the PR's choice or the project says so. Runs once per PR (the
 * result is kept); `killed` keeps the branch and says why, and "Delete branch" can still remove it later.
 */
export async function afterMerge(d: CleanupDeps, p: ProjectConfig, pr: number, o: { killed: boolean; defaultBranch: string; head?: string }): Promise<BranchResult | null> {
  if (await branchResult(d.state, p.id, pr)) return null;
  // Kept by the setting or the PR's choice: nothing is recorded, and the PR page offers "Delete branch".
  if (!deletesAfterMerge(p, await branchChoice(d.state, p.id, pr))) return null;
  if (o.killed) return save(d, p, pr, { status: 'kept', branch: o.head ?? '', reason: 'the kill switch was on when it merged' });
  const b = await d.client().prBranch(pr);
  if (b.state !== 'merged') return null;
  return remove(d, p, pr, 'masna', o.defaultBranch);
}

/** "Delete branch" on a merged or closed PR's page: the same checks, whatever the setting says. */
export async function deleteNow(d: CleanupDeps, p: ProjectConfig, pr: number, by: string, defaultBranch: string): Promise<BranchResult> {
  const b = await d.client().prBranch(pr);
  if (b.state === 'open') return { status: 'failed', branch: b.head, reason: 'the PR is still open', by, at: iso(d) };
  return remove(d, p, pr, by, defaultBranch);
}

/**
 * "Restore" on a PR whose branch Masna deleted: puts the branch back at the commit it had. Refused
 * (and nothing recorded) when Masna did not delete it, or a branch of that name exists again.
 */
export async function restore(d: CleanupDeps, p: ProjectConfig, pr: number, by: string): Promise<{ ok: true; result: BranchResult } | { ok: false; why: string }> {
  const r = await branchResult(d.state, p.id, pr);
  if (r?.status !== 'deleted' || !r.sha) return { ok: false, why: 'Masna did not delete this branch, so it has nothing to restore' };
  const made = await d.client().createBranch(r.branch, r.sha);
  if (made.exists) return { ok: false, why: `a branch named ${r.branch} exists again` };
  if (!made.created) return { ok: false, why: `GitHub refused: ${made.message}` };
  return { ok: true, result: await save(d, p, pr, { status: 'restored', branch: r.branch, sha: r.sha }, by) };
}

async function remove(d: CleanupDeps, p: ProjectConfig, pr: number, by: string, defaultBranch: string): Promise<BranchResult> {
  const client = d.client();
  const b = await client.prBranch(pr);
  const keep = (reason: string, sha?: string, final = false) => save(d, p, pr, { status: 'kept', branch: b.head, reason, ...(sha ? { sha } : {}), ...(final ? { final } : {}) }, by);
  if (b.fromFork) return keep('it is in a fork, not in this repository', undefined, true);
  if (!b.head) return keep('GitHub did not say which branch it is');
  const branch = await client.branchState(b.head);
  if (!branch) return save(d, p, pr, { status: 'gone', branch: b.head }, by);
  if (branch.protected) return keep('it is a protected branch', branch.sha, true);
  if (b.head === defaultBranch) return keep('it is the default branch', branch.sha, true);
  // The branch moved after the PR ended: someone kept working on it.
  if (branch.sha !== b.headSha) return keep(`it has new commits since the PR was ${b.state === 'merged' ? 'merged' : 'closed'}`, branch.sha);
  const using = await client.openPrsOn(b.head);
  const others = using.asHead.filter((n) => n !== pr);
  if (others.length) return keep(`open PR ${others.map((n) => `#${n}`).join(', ')} uses it`, branch.sha);
  const retargeted: number[] = [];
  for (const n of using.asBase) {
    try {
      await client.retargetPr(n, b.base);
      retargeted.push(n);
    } catch (e) {
      return save(d, p, pr, { status: 'kept', branch: b.head, sha: branch.sha, reason: `could not move PR #${n} onto ${b.base}: ${(e as Error).message}`, ...(retargeted.length ? { retargeted } : {}) }, by);
    }
  }
  const r = await client.deleteBranch(b.head);
  if (r.deleted) return save(d, p, pr, { status: 'deleted', branch: b.head, sha: branch.sha, ...(retargeted.length ? { retargeted } : {}) }, by);
  if (r.gone) return save(d, p, pr, { status: 'gone', branch: b.head }, by);
  return save(d, p, pr, { status: 'failed', branch: b.head, sha: branch.sha, reason: `GitHub refused: ${r.message}`, ...(retargeted.length ? { retargeted } : {}) }, by);
}

async function save(d: CleanupDeps, p: ProjectConfig, pr: number, r: Omit<BranchResult, 'by' | 'at'>, by = 'masna'): Promise<BranchResult> {
  const full: BranchResult = { ...r, by, at: iso(d) };
  await d.state.setCursor(resultKey(p.id, pr), JSON.stringify(full));
  await d.ledger.recordEvent(p.id, `branch.${full.status}`, { pr, branch: full.branch, ...(full.sha ? { sha: full.sha } : {}), ...(full.reason ? { reason: full.reason } : {}), ...(full.retargeted ? { retargeted: full.retargeted } : {}), by });
  return full;
}

const iso = (d: CleanupDeps) => (d.now ? d.now() : new Date()).toISOString();
