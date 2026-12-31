import type { Board, BoardApi, BoardItem } from '../src/board/client.ts';
import type { LinearApi, LinearComment, LinearIssue } from '../src/linear/client.ts';

/** In-memory Linear team for tests. */
export class FakeLinear implements LinearApi {
  issues = new Map<string, LinearIssue>();
  commentsBy = new Map<string, LinearComment[]>();
  history = new Map<string, { toState: string; actorEmail: string | null; at: string }>();
  attachments: { issueId: string; url: string }[] = [];
  states = ['Todo', 'Plan review', 'Approved', 'In Progress', 'In Review', 'Done', 'Canceled'];
  /** The next N comment() calls fail, as a Linear outage would. */
  failComments = 0;
  /** Who the API key belongs to. */
  me = { id: 'u-me', name: 'Dev', email: 'dev@example.com' };
  private seq = 0;
  private clock = Date.parse('2026-12-11T00:00:00Z');

  tick(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  addIssue(over: Partial<LinearIssue> = {}): LinearIssue {
    const n = ++this.seq;
    const issue: LinearIssue = {
      id: `iss${n}`, identifier: `ENG-${n}`, title: `Issue ${n}`, description: 'Do the thing', url: `https://linear.app/t/issue/ENG-${n}`,
      state: 'Todo', labels: ['factory'], assigneeId: this.me.id, creatorId: this.me.id, updatedAt: this.tick(), ...over,
    };
    this.issues.set(issue.id, issue);
    return issue;
  }

  edit(id: string, patch: Partial<LinearIssue>): void {
    Object.assign(this.issues.get(id)!, patch, { updatedAt: this.tick() });
  }

  /** A person moves the issue's status in Linear. */
  move(id: string, state: string, actorEmail: string | null): void {
    this.edit(id, { state });
    this.history.set(id, { toState: state, actorEmail, at: this.tick() });
  }

  personComment(id: string, body: string, email: string | null): void {
    const list = this.commentsBy.get(id) ?? [];
    list.push({ id: `c${++this.seq}`, body, createdAt: this.tick(), userEmail: email, userName: email });
    this.commentsBy.set(id, list);
    const issue = this.issues.get(id);
    if (issue) issue.updatedAt = this.tick();
  }

  factoryComments(id: string): LinearComment[] {
    return (this.commentsBy.get(id) ?? []).filter((c) => c.userEmail === 'factory');
  }

  /** Sub-issues by parent id; setState works on them too. */
  children = new Map<string, string[]>();

  addSubIssue(parent: string, over: Partial<LinearIssue> = {}): LinearIssue {
    const issue = this.addIssue({ labels: [], ...over });
    this.children.set(parent, [...(this.children.get(parent) ?? []), issue.id]);
    return issue;
  }

  async subIssues(parent: string): Promise<LinearIssue[]> {
    return (this.children.get(parent) ?? []).map((id) => ({ ...this.issues.get(id)! }));
  }

  async listIssues(_team: string, label: string, since: string | null, project?: string): Promise<LinearIssue[]> {
    return [...this.issues.values()]
      .filter((i) => i.labels.includes(label) && (!since || i.updatedAt > since) && (!project || i.project === project))
      .map((i) => ({ ...i }));
  }
  async issuesById(ids: string[]): Promise<LinearIssue[]> {
    return ids.flatMap((id) => (this.issues.has(id) ? [{ ...this.issues.get(id)! }] : []));
  }
  async comments(issueId: string): Promise<LinearComment[]> {
    return [...(this.commentsBy.get(issueId) ?? [])];
  }
  async teamStates(): Promise<{ id: string; name: string }[]> {
    return this.states.map((name) => ({ id: `st:${name}`, name }));
  }
  async createIssue(_team: string, label: string, title: string, description: string, project?: string, assigneeId?: string): Promise<LinearIssue> {
    return this.addIssue({ title, description, labels: [label], assigneeId: assigneeId ?? null, ...(project ? { project } : {}) });
  }
  async viewer() {
    return { ...this.me };
  }
  async assign(issueId: string, userId: string): Promise<void> {
    this.edit(issueId, { assigneeId: userId });
  }
  async setState(issueId: string, stateId: string): Promise<void> {
    this.edit(issueId, { state: stateId.replace(/^st:/, '') });
    this.history.set(issueId, { toState: stateId.replace(/^st:/, ''), actorEmail: 'factory', at: this.tick() });
  }
  async comment(issueId: string, body: string): Promise<string> {
    if (this.failComments > 0) {
      this.failComments--;
      throw new Error('Linear 503');
    }
    const list = this.commentsBy.get(issueId) ?? [];
    const id = `c${++this.seq}`;
    list.push({ id, body, createdAt: this.tick(), userEmail: 'factory', userName: 'factory' });
    this.commentsBy.set(issueId, list);
    const issue = this.issues.get(issueId);
    if (issue) issue.updatedAt = this.tick(); // Linear bumps updatedAt on any comment
    return id;
  }
  async editComment(commentId: string, body: string): Promise<void> {
    for (const list of this.commentsBy.values()) for (const c of list) if (c.id === commentId) c.body = body;
  }
  async attachUrl(issueId: string, url: string): Promise<void> {
    this.attachments.push({ issueId, url });
  }
  async lastStateChange(issueId: string) {
    return this.history.get(issueId) ?? null;
  }
}

// ---------------------------------------------------------------------------
// Phase 3: a fake GitHub write client for enforce mode.

import type { CheckResult, CheckRunInfo, ReviewInfo, StatusInfo } from '../src/enforce/check.ts';
import type { BranchRules } from '../src/enforce/protection.ts';
import type { BranchState, EnforceClient, PrBranch, PrMergeState, PullInfo } from '../src/hosts/github-enforce.ts';

export class FakeEnforceClient implements EnforceClient {
  identity: 'app' | 'token' = 'app';
  rules: BranchRules = { requiredChecks: [{ context: 'masna/gate', appId: 42 }], requiredReviews: 0, strict: true, mergeQueue: false, allowAutoMerge: true, readable: { classic: true } };
  runs = new Map<string, CheckRunInfo[]>();
  stats = new Map<string, StatusInfo[]>();
  reviewList = new Map<number, ReviewInfo[]>();
  writersSet = new Set(['ann', 'bob', 'sara']);
  teams = new Map<string, string[]>();
  files = new Map<string, string>();
  prs = new Map<number, PrMergeState>();
  queue: { pr: number; headSha: string; groupSha: string | null }[] = [];
  posted: { sha: string; result: CheckResult; detailsUrl?: string }[] = [];
  merges: { pr: number; sha: string; method: string }[] = [];
  updates: number[] = [];
  /** Messages GitHub refuses the next merges with, one per attempt. */
  refuseMerge: string[] = [];
  enqueued: string[] = [];
  dequeued: string[] = [];
  armed: { nodeId: string; method: string; oid: string }[] = [];
  disarmed: string[] = [];
  comments: { pr: number; body: string }[] = [];

  /** A PR with green CI ("test"), open and mergeable. */
  pr(n: number, head: string, o: Partial<PrMergeState> = {}): void {
    this.prs.set(n, { mergeable: true, behind: false, nodeId: `PR_${n}`, fromFork: false, headSha: head, ...o });
    this.runs.set(head, [{ name: 'test', status: 'completed', conclusion: 'success', id: 1 }]);
  }

  async login() { return 'masna[bot]'; }
  async appId() { return 42; }
  actions: boolean | null = true;
  async actionsWrite() { return this.actions; }
  async postCheck(sha: string, result: CheckResult, detailsUrl?: string) { this.posted.push({ sha, result, detailsUrl }); return String(this.posted.length); }
  async checkRuns(sha: string) { return this.runs.get(sha) ?? []; }
  async statuses(sha: string) { return this.stats.get(sha) ?? []; }
  async reviews(pr: number) { return this.reviewList.get(pr) ?? []; }
  async canWrite(login: string) { return this.writersSet.has(login.toLowerCase()); }
  async teamMembers(org: string, team: string) {
    const m = this.teams.get(`${org}/${team}`);
    if (!m) throw new Error(`cannot read members of team ${org}/${team}`);
    return m;
  }
  async readFile(ref: string, path: string) { return this.files.get(`${ref}:${path}`) ?? null; }
  async branchRules() { return structuredClone(this.rules); }
  async mergeable(pr: number) {
    const p = this.prs.get(pr);
    if (!p) throw new Error(`no PR ${pr}`);
    return { ...p };
  }
  async merge(pr: number, sha: string, method: string) {
    const p = this.prs.get(pr)!;
    if (p.headSha !== sha) return { merged: false, message: 'Head branch was modified. Review and try the merge again.' };
    const refused = this.refuseMerge.shift();
    if (refused) return { merged: false, message: refused };
    this.merges.push({ pr, sha, method });
    return { merged: true, message: 'merged' };
  }
  async updateBranch(pr: number) { this.updates.push(pr); return true; }
  async enqueue(nodeId: string) { this.enqueued.push(nodeId); }
  async dequeue(nodeId: string) { this.dequeued.push(nodeId); }
  async enableAutoMerge(nodeId: string, method: string, oid: string) { this.armed.push({ nodeId, method, oid }); }
  /** How many of the next disarm calls fail (GitHub error). */
  failDisarm = 0;
  async disableAutoMerge(nodeId: string) {
    if (this.failDisarm > 0 && this.failDisarm--) throw new Error('GitHub 502');
    this.disarmed.push(nodeId);
  }
  async queueEntries() { return this.queue; }

  // Branch cleanup after a merge.
  prBranches = new Map<number, PrBranch>();
  branches = new Map<string, BranchState>();
  /** Open PRs by number: their head and base branch. */
  openOn = new Map<number, { head: string; base: string }>();
  retargeted: { pr: number; base: string }[] = [];
  deleted: string[] = [];
  /** Branch name → GitHub's refusal message. */
  refuseDelete = new Map<string, string>();
  repoAutoDelete = false;
  /** A merged PR from branch `head` into main, with the branch still there at the PR's head. */
  branchPr(n: number, head: string, o: Partial<PrBranch> = {}): void {
    const b: PrBranch = { head, base: 'main', headSha: `h${n}`, fromFork: false, state: 'merged', author: 'dev', ...o };
    this.prBranches.set(n, b);
    if (!b.fromFork) this.branches.set(head, { sha: b.headSha, protected: false });
  }
  async prBranch(pr: number) {
    const b = this.prBranches.get(pr);
    if (!b) throw new Error(`no PR ${pr}`);
    return { ...b };
  }
  async branchState(branch: string) { const b = this.branches.get(branch); return b ? { ...b } : null; }
  async openPrsOn(branch: string) {
    const open = [...this.openOn.entries()];
    return { asHead: open.filter(([, x]) => x.head === branch).map(([n]) => n), asBase: open.filter(([, x]) => x.base === branch).map(([n]) => n) };
  }
  async retargetPr(pr: number, base: string) {
    this.retargeted.push({ pr, base });
    const o = this.openOn.get(pr);
    if (o) o.base = base;
  }
  async deleteBranch(branch: string) {
    const refused = this.refuseDelete.get(branch);
    if (refused) return { deleted: false, gone: false, message: refused };
    if (!this.branches.has(branch)) return { deleted: false, gone: true, message: 'Reference does not exist' };
    this.branches.delete(branch);
    this.deleted.push(branch);
    return { deleted: true, gone: false, message: '' };
  }
  async autoDeletesBranches() { return this.repoAutoDelete; }
  async createBranch(branch: string, sha: string) {
    if (this.branches.has(branch)) return { created: false, exists: true, message: 'Reference already exists' };
    this.branches.set(branch, { sha, protected: false });
    return { created: true, exists: false, message: '' };
  }
  async comment(pr: number, body: string) { this.comments.push({ pr, body }); }
  /** "from>head" pairs whose head is a clean merge of the default branch into from. */
  baseOnly = new Set<string>();
  async baseOnlyUpdate(from: string, head: string) { return this.baseOnly.has(`${from}>${head}`); }

  // Post-merge watch.
  pulls = new Map<number, PullInfo>();
  parents = new Map<string, string[]>();
  tips = new Map<string, string>();
  /** branch → commits newest first, each with its first parent. */
  history = new Map<string, { sha: string; parent: string }[]>();
  commitPrs = new Map<string, number[]>();
  /** Run ids that may be re-run; anything else answers "not allowed". */
  rerunnable = new Set<number>();
  reruns: number[] = [];
  opened: { number: number; head: string; base: string; title: string; body: string }[] = [];
  reviewRequests: { pr: number; logins: string[] }[] = [];
  closed: number[] = [];
  nextPr = 100;

  /** A merged PR (merged by `mergedBy`, default a person) with its merge commit on main. */
  merged(n: number, o: Partial<PullInfo> & { mergeSha: string }): void {
    this.pulls.set(n, { title: `PR ${n}`, author: 'dev', authorIsBot: false, mergedBy: 'ann', mergedAt: '2026-12-11T10:00:00Z', commits: 1, state: 'merged', headSha: `h${n}`, ...o });
  }

  async gitToken() { return 'fake-token'; }
  async pullInfo(pr: number) {
    // A PR the test never set up reads as open: nothing to watch.
    const p = this.pulls.get(pr) ?? { title: `PR ${pr}`, author: 'dev', authorIsBot: false, mergedBy: null, mergeSha: null, mergedAt: null, commits: 1, state: 'open' as const, headSha: '' };
    return { ...p };
  }
  async commitParents(sha: string) { return this.parents.get(sha) ?? []; }
  async branchTip(branch: string) {
    const t = this.tips.get(branch);
    if (!t) throw new Error(`no branch ${branch}`);
    return t;
  }
  async firstParentChild(branch: string, sha: string) { return (this.history.get(branch) ?? []).find((c) => c.parent === sha)?.sha ?? null; }
  async prsForCommit(sha: string) { return this.commitPrs.get(sha) ?? []; }
  async rerunFailedJobs(runId: number) {
    if (!this.rerunnable.has(runId)) return false;
    this.reruns.push(runId);
    return true;
  }
  async openPullRequest(o: { head: string; base: string; title: string; body: string }) {
    const number = this.nextPr++;
    this.opened.push({ number, ...o });
    this.pulls.set(number, { title: o.title, author: 'masna[bot]', authorIsBot: true, mergedBy: null, mergeSha: null, mergedAt: null, commits: 1, state: 'open', headSha: '' });
    return { number, url: `https://github.com/acme/web/pull/${number}` };
  }
  failReviewsOnce = false;
  async openPrFor(branch: string) {
    const o = [...this.opened].reverse().find((x) => x.head === branch && this.pulls.get(x.number)?.state === 'open');
    return o ? { number: o.number, url: `https://github.com/acme/web/pull/${o.number}` } : null;
  }
  async requestReviewers(pr: number, logins: string[]) {
    if (this.failReviewsOnce) {
      this.failReviewsOnce = false;
      throw new Error('GitHub 502 requesting reviewers');
    }
    const people = logins.filter((l) => l && !/\[bot\]$/.test(l));
    if (people.length) this.reviewRequests.push({ pr, logins: people });
  }
  async closePullRequest(pr: number) {
    this.closed.push(pr);
    const p = this.pulls.get(pr);
    if (p) p.state = 'closed';
  }
}

/** In-memory GitHub Projects board for tests. */
export class FakeBoard implements BoardApi {
  cards = new Map<string, BoardItem>();
  columns = ['Todo', 'Ready for Masna', 'Plan review', 'Approved', 'In Progress', 'In Review', 'Done', 'Canceled'];
  login = 'dev';
  private seq = 0;

  add(over: Partial<BoardItem> = {}): BoardItem {
    const n = ++this.seq;
    const kind = over.kind ?? 'draft';
    const card: BoardItem = {
      id: `PVTI_${n}`, kind, title: `Card ${n}`, body: 'Do the thing', status: 'Ready for Masna', archived: false,
      url: `https://github.com/users/dev/projects/1?pane=item&itemId=${n}`, ...(kind === 'draft' ? { draftId: `DI_${n}` } : {}), ...over,
    };
    this.cards.set(card.id, card);
    return card;
  }

  /** A person drags the card to a column. */
  move(id: string, status: string): void {
    this.cards.get(id)!.status = status;
  }

  async viewer(): Promise<string> {
    return this.login;
  }
  async board(): Promise<Board> {
    return { id: 'PVT_1', title: 'Work', statusFieldId: 'F_1', columns: this.columns.map((name) => ({ id: `opt:${name}`, name })) };
  }
  async items(): Promise<BoardItem[]> {
    return [...this.cards.values()].map((c) => ({ ...c }));
  }
  async item(id: string): Promise<BoardItem | null> {
    const c = this.cards.get(id);
    return c ? { ...c } : null;
  }
  async setStatus(_board: string, itemId: string, _field: string, columnId: string): Promise<void> {
    this.cards.get(itemId)!.status = columnId.slice(4);
  }
  async addDraft(_board: string, title: string, body: string): Promise<BoardItem> {
    return { ...this.add({ title, body, status: null }) };
  }
  async editDraft(draftId: string, body: string): Promise<void> {
    [...this.cards.values()].find((c) => c.draftId === draftId)!.body = body;
  }
}
