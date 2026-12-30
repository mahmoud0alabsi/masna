// What the top and the bottom of the task page say: the chip beside the title (whose turn it is),
// the "why it needs you" box, and the one line on the action bar. Each is a sentence or two from
// what the app already knows about the task and its pull request. Pure, so each case is unit-tested.

import type { CanvasItem, PrDetail, TaskDetail } from '@api/types.ts';
import { riskChip, type ChipTone } from './chip.ts';
import { taskOutcome } from './pipeline.ts';
import { prHeading } from './prHeading.ts';
import { prInput, shortName, summary, whatAndWhy, type Seg } from './prStatus.ts';
import { taskHref } from './route.ts';
import { whoMayApprove } from './tasks.ts';

type Detail = Pick<TaskDetail, 'task' | 'pr' | 'runs' | 'tests' | 'need' | 'canApproveHere' | 'approveNote' | 'waitsFor'> & { asks?: TaskDetail['asks'] };
type Run = TaskDetail['runs'][number];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const sentence = (s: string) => cap(s.trim()).replace(/([^.!?])$/, '$1.');
const AGENT_STATES = new Set(['planning', 'building', 'reviewing', 'fixing']);

/** The chip beside the title: what is asked or what is happening, coloured by who acts. */
export function stateChip(d: Detail): { label: string; tone: ChipTone } {
  const t = d.task;
  if (t.held) return { label: 'Paused', tone: 'you' };
  if (t.state === 'plan_review') return { label: 'Approve the plan', tone: 'you' };
  if (t.state === 'test_review') return { label: 'Check the tests', tone: 'you' };
  if (t.state === 'stuck') return { label: 'Stuck', tone: 'bad' };
  if (t.state === 'cancelled') return { label: 'Cancelled', tone: 'neutral' };
  const outcome = taskOutcome({ ...t, mergedBy: d.pr?.mergedBy });
  if (t.state === 'done') return { label: outcome, tone: 'ok' };
  const pr = prHeading(d as TaskDetail);
  if (pr) return { label: pr.badge, tone: pr.tone };
  return { label: outcome, tone: AGENT_STATES.has(t.state) ? 'agent' : 'masna' };
}

export interface Why {
  /** Your turn, or something failed; on the Review tab also: agents at work, Masna's rules acted, it is merged, or nothing more happens. */
  tone: 'you' | 'bad' | 'agent' | 'masna' | 'ok' | 'neutral';
  heading: string;
  /** One or two sentences; parts may be marked as a file, a risk, or good or bad news. */
  lead: Seg[];
  /** A quieter line under it: the rule that decided, who may approve. */
  fine?: string;
  /** With `fine`: a file named in it, shown as code. */
  code?: string;
  /** With `fine`: the rule that decided can be opened (the project's gate settings). */
  rule?: boolean;
}

/** "repo:main:.masna/policy.yml" as the file and the branch it was read from. */
export function policyWords(source: string | null | undefined): { file: string; branch: string | null } | null {
  if (!source) return null;
  const m = /^repo:([^:]+):(.+)$/.exec(source);
  return m ? { file: m[2], branch: m[1] } : { file: source, branch: null };
}

const policyLine = (pr?: PrDetail | null): Pick<Why, 'fine' | 'code' | 'rule'> => {
  const policy = policyWords(pr?.history[0]?.policySource);
  return policy ? { fine: `Decided by {file}${policy.branch ? ` on ${policy.branch}` : ''}.`, code: policy.file, rule: true } : {};
};

const TESTS_WHY: Record<string, string> = {
  dispute: 'The build agent says a test written first is wrong. Approving keeps the tests as they are; or ask for other tests.',
  not_red: 'The new tests already pass on the old code, so they may not test the change. Read them before anything is built.',
  approval: 'The tests were written before any code changed. Read them: once you approve, they are locked and the build starts.',
};

/**
 * Why the task needs the person, when it does: the plan or the tests wait, the pull request waits
 * for their review, CI fails on it, or the task is stuck. Null when nothing is asked of them.
 */
export function taskWhy(d: Detail, pr?: PrDetail | null): Why | null {
  const t = d.task;
  const heading = 'Why this one needs you';
  if (t.state === 'plan_review') {
    const bad = d.need !== null && !Array.isArray(d.need);
    return {
      tone: bad ? 'bad' : 'you',
      heading: bad ? 'The plan cannot be approved yet' : heading,
      lead: [{ text: 'The plan is written and waits for your approval. Nothing is built until it is approved.' }],
      fine: [whoMayApprove(d.need), !d.canApproveHere && d.approveNote ? d.approveNote : ''].filter(Boolean).join(' '),
    };
  }
  if (t.state === 'test_review') return { tone: 'you', heading, lead: [{ text: TESTS_WHY[d.tests?.waiting?.why ?? 'approval'] ?? TESTS_WHY.approval }] };
  if (t.state === 'stuck') {
    // How many fix rounds it used is on the line under the title.
    return { tone: 'bad', heading: 'This task is stuck', lead: [{ text: t.stuckReason ? sentence(t.stuckReason) : 'No reason was recorded.' }] };
  }
  const head = prHeading(d as TaskDetail);
  if (!head?.you) return null;
  if (d.pr?.waiting === 'ci_failing') {
    const f = pr?.failing?.[0];
    const what = f ? ` ${f.step ? `“${f.step.replace(/^Run /, '')}” in ${f.name}` : f.name} failed.` : '';
    return { tone: 'bad', heading: 'CI is failing on the pull request', lead: [{ text: `It cannot merge until CI passes.${what}` }], ...(f?.error ? { fine: f.error.split('\n')[0].slice(0, 240) } : {}) };
  }
  // The gate's own sentence once the PR's detail is read; until then, what the task knows.
  const lead = pr?.history.length ? summary(prInput(pr, false)) : [{ text: head.text }];
  return { tone: 'you', heading, lead, ...policyLine(pr) };
}

/**
 * What the Review tab opens with, in every state: why the task needs the person when it does
 * (`taskWhy`), and otherwise what happened or what is going on, from what is recorded. A merged
 * task says who merged it and what the gate had decided, in the past tense; an open pull request
 * that does not wait for the person says who it waits on; a task still with the agents says so.
 */
export function reviewWhy(d: Detail, pr?: PrDetail | null): Why {
  const asked = taskWhy(d, pr);
  if (asked) return asked;
  const t = d.task;
  // Paused with no agent left running: nothing moves until Resume. Only here: the other tabs have the bar.
  if (t.held && !d.runs.some((r) => !r.endedAt)) return { tone: 'you', heading: 'Why this one needs you', lead: [{ text: barLine(d)!.text }] };
  const read = pr?.history.length ? pr : null;
  const gate = d.pr?.gate;
  if (t.state === 'done' || d.pr?.state === 'merged') {
    const by = d.pr?.mergedBy;
    const heading = by === 'factory' ? 'Merged by your rules' : by === 'person' ? 'Merged by you' : d.pr?.state === 'merged' ? 'Merged' : 'Done';
    const tone = by === 'factory' ? 'masna' : 'ok';
    if (!d.pr) return { tone, heading, lead: [{ text: 'This task is marked done. It has no pull request.' }] };
    if (!read) {
      const rated = gate ? `The gate rated this pull request ${gate.tier} risk. ` : '';
      return { tone, heading, lead: [{ text: `${rated}${by === 'factory' ? 'Masna merged it on its own.' : by === 'person' ? 'A person merged it.' : 'It is merged.'}` }] };
    }
    const input = prInput(read, false);
    const { what, because } = whatAndWhy(input, true);
    const who = read.approvedBy ? shortName(read.approvedBy) : null;
    const merged = who ? `It was merged after ${who} approved it.` : by === 'person' ? 'A person merged it on GitHub.' : 'It was merged.';
    const end =
      by === 'factory'
        ? ', so your rules let Masna merge it on its own once the checks passed.'
        : input.verdict === 'needs_human'
          ? `, so it needed a person. ${merged}`
          : `, which did not need a person by your rules. ${merged}`;
    return { tone, heading, lead: [...what, ...because, { text: end }], ...policyLine(read) };
  }
  if (t.state === 'cancelled') return { tone: 'neutral', heading: 'This task was cancelled', lead: [{ text: d.pr ? 'Nothing more happens on it. What was reviewed before it stopped is below.' : 'Nothing more happens on it.' }] };
  if (d.pr?.state === 'closed') return { tone: 'neutral', heading: 'The pull request was closed', lead: [{ text: 'It was closed without merging, so nothing is asked of you.' }] };
  if (d.runs.some((r) => !r.endedAt)) {
    return { tone: 'agent', heading: 'Agents are working on it', lead: [{ text: `An agent is at work on this ${t.prNumber ? 'pull request' : 'task'}. Nothing is asked of you until it finishes.` }] };
  }
  const head = prHeading(d as TaskDetail);
  if (head) return { tone: 'masna', heading: head.badge, lead: read ? summary(prInput(read, false)) : [{ text: head.text }], ...policyLine(read) };
  return { tone: 'agent', heading: 'Nothing is asked of you yet', lead: [{ text: 'This task is still with the agents and the checks. It comes to you when there is something to decide.' }] };
}

export type BarTone = 'you' | 'bad' | 'ok' | 'masna' | 'agent' | 'idle';

export interface BarLine {
  tone: BarTone;
  /** The sentence a wide bar shows. */
  text: string;
  /** The same in a few words, for a bar with no room for a sentence: a phone, the Inbox's split view. */
  short: string;
  /** What is happening after a press, in order; the bar draws these instead of the sentence. */
  steps?: BarStep[];
  /** The bar offers "Check again": GitHub refused the merge. */
  recheck?: boolean;
}

export interface BarStep {
  label: string;
  state: 'done' | 'now' | 'next';
}

const steps = (first: string, now: string, next: string): BarStep[] => [{ label: first, state: 'done' }, { label: now, state: 'now' }, { label: next, state: 'next' }];

/** An approved pull request on its way in: GitHub takes a moment, sometimes after trying again. */
const merging = (number: number, retrying: boolean): BarLine => ({
  tone: 'masna',
  text: retrying ? 'Approved. GitHub refused the merge for now, and Masna tries again shortly.' : `Approved. Merging PR #${number}.`,
  short: retrying ? 'Retrying…' : 'Merging…',
  steps: steps('Approved', retrying ? 'Retrying the merge' : `Merging PR #${number}`, 'Done'),
});

/** An approved task that does not build yet, with what it waits for. */
function waiting(w: NonNullable<Detail['waitsFor']>): BarLine {
  const names = w.tasks.map((n) => `#${n}`);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const more = w.files.length > 1 ? ` and ${w.files.length - 1} more` : '';
  const text = w.why === 'files'
    ? `Plan approved. Waiting for ${list} to be merged or closed, because of ${w.files[0]}${more}.`
    : `Plan approved. Waiting for ${list} to finish building.`;
  return { tone: 'agent', text, short: `Waiting for ${list}` };
}

/**
 * The action bar's one line, for a task that waits for the person, is stuck, or is moving on from
 * something they just approved; null otherwise, and then there is no bar. What happens to the branch is not said here: the pull
 * request's panel, which the line opens, and the question before merging both say it.
 */
export function barLine(d: Detail, pr?: PrDetail | null): BarLine | null {
  const t = d.task;
  if (t.held?.reason === 'cost limit') {
    return { tone: 'you', text: `Paused: it has cost $${(t.held.spent ?? 0).toFixed(2)}, and its limit is $${(t.held.limit ?? 0).toFixed(2)}. Resume allows that much again.`, short: 'Cost limit reached' };
  }
  if (t.held) return { tone: 'you', text: 'Paused. An agent already running finishes, and nothing new starts until you resume.', short: 'Paused' };
  if (t.state === 'plan_review') {
    return d.canApproveHere
      ? { tone: 'you', text: 'The plan waits for your approval.', short: 'Plan waits for you' }
      : { tone: 'you', text: d.approveNote || 'The plan waits for approval.', short: 'Plan waits for approval' };
  }
  if (t.state === 'test_review') return { tone: 'you', text: 'The tests wait for you. Nothing is built yet.', short: 'Tests wait for you' };
  if (t.state === 'stuck') {
    const out = t.resumeState === 'fixing' && t.fixRounds >= t.fixGrant;
    const pushed = t.prNumber ? '' : 'Nothing was pushed to GitHub. ';
    return { tone: 'bad', text: `${pushed}${out ? 'The fix rounds are used up.' : 'Retry picks it up where it stopped.'}`, short: out ? 'Fix rounds used up' : 'Stuck, retry resumes it' };
  }
  if (t.state === 'approved' && d.waitsFor) return waiting(d.waitsFor);
  if (t.state === 'approved') return { tone: 'agent', text: 'Plan approved. Preparing the workspace.', short: 'Preparing…', steps: steps('Plan approved', 'Preparing the workspace', 'Building') };
  if (takesNote(d)) return { tone: 'agent', text: 'Agents are writing. A note reaches the one at work.', short: 'Agents at work' };
  const head = prHeading(d as TaskDetail);
  if (head && pr?.refused) {
    if (pr.refused.retrying) return merging(t.prNumber!, true);
    return { tone: 'bad', text: `Not merged. GitHub refused: ${pr.refused.message.replace(/\.?$/, '.')}`, short: 'Not merged', recheck: true };
  }
  if (head && d.pr?.waiting === 'approved') return merging(t.prNumber!, false);
  if (!head?.you) return null;
  if (d.pr?.waiting === 'ci_failing') return { tone: 'bad', text: 'CI is failing. It cannot merge until CI passes.', short: 'CI is failing' };
  if (!pr) return { tone: 'you', text: head.text, short: 'Waits for your review' };
  if (pr.ci === 'passing') return { tone: 'ok', text: 'Checks passed.', short: 'Checks passed' };
  if (pr.ci === 'failing') return { tone: 'bad', text: 'CI is failing.', short: 'CI is failing' };
  return pr.ci === 'running' ? { tone: 'you', text: 'Checks are still running.', short: 'Checks running' } : { tone: 'you', text: 'No checks reported yet.', short: 'No checks yet' };
}

/** After a merge: the newest other task that waits for you, so the bar can take you on; null when none does. */
export function nextWaiting(items: Pick<CanvasItem, 'kind' | 'signal' | 'task' | 'num' | 'updatedAt'>[], current: number, project: string): { label: string; href: string } | null {
  const next = items
    .filter((i) => i.kind === 'task' && i.signal === 'needs_person' && i.task !== current)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!next) return null;
  const num = next.num ?? next.task!;
  return { label: `Next: task #${num}`, href: taskHref(project, num) };
}

/**
 * The retry button of a stuck task: "Allow 2 more rounds" when the rounds ran out (the engine says
 * how many a retry allows), else another try.
 */
export function retryLabel(t: Pick<TaskDetail['task'], 'state' | 'resumeState' | 'fixRounds' | 'fixGrant'>, moreRounds?: number | null): string {
  if (t.state !== 'stuck') return 'Retry';
  if (moreRounds) return `Allow ${moreRounds} more ${moreRounds === 1 ? 'round' : 'rounds'}`;
  return t.resumeState === 'fixing' && t.fixRounds >= t.fixGrant ? 'Allow more fix rounds' : 'Retry';
}

/** An agent is writing, or about to: you can send it a note. */
const takesNote = (d: Detail): boolean => ['planning', 'approved', 'building', 'fixing'].includes(d.task.state) && d.task.source !== 'pr' && d.asks?.note === null;

export interface NoteOffer {
  kind: 'send-back' | 'hint' | 'note';
  /** The button's words, which are also the dialog's title. */
  label: string;
  /** The button's words where the bar has no room for them all. */
  short: string;
  /** Why the button cannot be used right now; null when it can. */
  blocked: string | null;
}

/**
 * The button on the action bar that opens a note for the agents, when the task has one: "Send back
 * with a note" beside approving a pull request that waits for the person, "Give the agents a hint"
 * on a task stuck where an agent builds or fixes. A pull request Masna did not open, or one that
 * does not wait for the person, has no such button; a person who may not ask sees it, with the reason.
 */
export function noteOffer(d: Detail, mayAsk: boolean): NoteOffer | null {
  const t = d.task;
  const who = mayAsk ? null : 'Asking the agents here needs you to be the one who approves plans.';
  if (t.state === 'stuck') {
    if (t.resumeState !== 'building' && t.resumeState !== 'fixing') return null;
    return { kind: 'hint', label: 'Give the agents a hint', short: 'Give a hint', blocked: d.asks ? d.asks.hint : who };
  }
  if (takesNote(d)) return { kind: 'note', label: 'Send a note', short: 'Note', blocked: who };
  if (t.state !== 'pr_open' || t.source === 'pr' || !t.prNumber) return null;
  if (!prHeading(d as TaskDetail)?.you) return null;
  return { kind: 'send-back', label: 'Send back with a note', short: 'Send back', blocked: d.asks ? d.asks.fix : who };
}

export interface CrumbPart {
  label: string;
  /** Absent for the page you are on. */
  href?: string;
  /** Opens outside the app. */
  external?: boolean;
  /** A link set apart from the trail: the task's card in Linear or on the GitHub board. */
  aside?: boolean;
}

/** The small trail over the title: project, task, its pull request, and its card outside Masna. */
export function taskCrumb(t: Pick<TaskDetail['task'], 'id' | 'num' | 'project' | 'prNumber'>, links: { project: string; pr?: string | null; card?: { label: string; href?: string | null } | null }): CrumbPart[] {
  return [
    { label: t.project, href: links.project },
    { label: `Task #${t.num ?? t.id}` },
    ...(t.prNumber ? [{ label: `PR #${t.prNumber}`, ...(links.pr ? { href: links.pr, external: true } : {}) }] : []),
    ...(links.card ? [{ label: links.card.label, aside: true, ...(links.card.href ? { href: links.card.href, external: true } : {}) }] : []),
  ];
}

/** "32 min of agent time": the agents' runs added up, not the time the task waited. */
export function agentTimeText(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s of agent time`;
  const m = Math.round(s / 60);
  return `${m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`} of agent time`;
}

export type MetaItem =
  | { kind: 'chip'; label: string; tone: ChipTone }
  /** A state said as a coloured word: whose turn it is. */
  | { kind: 'word'; label: string; tone: ChipTone }
  | { kind: 'text'; text: string; title?: string }
  | { kind: 'lines'; files: number; added: number; removed: number };

const n = (x: number) => x.toLocaleString('en-US');
const WAITS_FOR_AGENTS = new Set(['new', 'planning', 'approved', 'building', 'reviewing', 'fixing', 'plan_review', 'test_review']);

/**
 * The line under the title. A task that waits for you leads with what you are judging (its risk
 * and size); one that is stuck, at work or finished leads with that state. Then what it took:
 * agent time and cost.
 */
export function headMeta(
  d: Detail & Pick<TaskDetail, 'costUsd' | 'history'>,
  x: { now: number; risk?: string | null; files: { additions: number; deletions: number }[]; agentMs: number },
): MetaItem[] {
  const t = d.task;
  const out: MetaItem[] = [];
  const chip = stateChip(d);
  if (t.state === 'stuck') out.push({ kind: 'chip', ...chip });
  else if (chip.tone !== 'you') out.push({ kind: 'word', ...chip });
  if (x.risk) out.push({ kind: 'chip', label: `${x.risk.charAt(0).toUpperCase()}${x.risk.slice(1)} risk`, tone: riskChip(x.risk) });
  if (x.files.length) out.push({ kind: 'lines', files: x.files.length, added: x.files.reduce((a, f) => a + f.additions, 0), removed: x.files.reduce((a, f) => a + f.deletions, 0) });
  if (t.state === 'plan_review') {
    const plan = d.history.find((s) => s.part === 'plan' && s.durationMs !== undefined);
    if (plan?.durationMs) out.push({ kind: 'text', text: `Plan written in ${shortSpan(plan.durationMs)}` });
    if (t.planFiles.length) out.push({ kind: 'text', text: `${t.planFiles.length} ${t.planFiles.length === 1 ? 'file' : 'files'}` });
  }
  if (t.state === 'stuck' && t.fixRounds > 0) out.push({ kind: 'text', text: `${t.fixRounds} ${t.fixRounds === 1 ? 'fix round' : 'fix rounds'} used`, title: `${t.fixRounds} of ${t.fixGrant} allowed` });
  const working = chip.tone === 'agent';
  if (working) out.push({ kind: 'text', text: `${shortSpan(Math.max(0, x.now - Date.parse(t.createdAt)))} in`, title: 'Since the task was asked for' });
  const agent = agentTimeText(x.agentMs);
  if (agent && !working) out.push({ kind: 'text', text: agent, title: 'The time agents ran, added up' });
  if (d.costUsd !== undefined) out.push({ kind: 'text', text: `$${d.costUsd.toFixed(2)}${WAITS_FOR_AGENTS.has(t.state) ? ' so far' : ''}`, title: 'Sum of the agent runs that reported a cost' });
  return out;
}

/** "58s", "6 min", "1 h 5 min". */
function shortSpan(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

export interface FailingTest {
  /** The test file, when the output names it. */
  file?: string;
  name: string;
}

const strip = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

/**
 * The tests a run's output names as failing, for the common runners: vitest and jest ("FAIL file >
 * suite > test", "× test"), node:test ("✖ test", "not ok 3 - test"). Each test once, at most `max`.
 * Empty when the output names none: nothing is guessed.
 */
export function failingTests(output: string, max = 8): FailingTest[] {
  const out: FailingTest[] = [];
  const seen = new Set<string>();
  const add = (name: string, file?: string) => {
    const clean = name.trim().replace(/\s+\(?\d+(\.\d+)?\s?m?s\)?$/, '');
    const key = `${file ?? ''}|${clean}`;
    if (!clean || seen.has(key) || [...seen].some((k) => k.endsWith(`|${clean}`))) return;
    seen.add(key);
    out.push({ ...(file ? { file } : {}), name: clean });
  };
  for (const raw of strip(output).split('\n')) {
    const line = raw.trim();
    let m: RegExpExecArray | null;
    if ((m = /^(?:FAIL|✗|×|❯)\s+(\S+\.[cm]?[jt]sx?)\s+>\s+(.+)$/.exec(line))) add(m[2].split(' > ').pop()!, m[1].split('/').pop());
    else if ((m = /^(?:×|✗|✖|✕)\s+(.+)$/.exec(line)) && !/^\d+ (tests?|failed)/.test(m[1])) add(m[1]);
    else if ((m = /^not ok \d+ -\s+(.+)$/.exec(line))) add(m[1]);
  }
  return out.slice(0, max);
}

/** The tests still failing on a stuck task: read from its latest test run, when that run failed. */
export function stillFailing(runs: Pick<Run, 'role' | 'ok' | 'endedAt' | 'summary'>[]): FailingTest[] {
  const last = [...runs].reverse().find((r) => (r.role === 'test' || r.role === 'ci') && r.endedAt);
  return last && !last.ok ? failingTests(last.summary ?? '') : [];
}

/** What usually gets a stuck task going again, by where it stopped. Advice, not a reading of this task. */
export function stuckHelp(t: Pick<TaskDetail['task'], 'state' | 'resumeState' | 'fixRounds' | 'fixGrant'>): string | null {
  if (t.state !== 'stuck') return null;
  if (t.resumeState === 'fixing' && t.fixRounds >= t.fixGrant)
    return 'When the fix rounds run out, the agents are often going back and forth between two readings of the request. Open the last failing run in the timeline to see which. Allowing more rounds lets them try again; if the tests and the code disagree, say which side is right in the request first.';
  if (t.resumeState === 'planning') return 'The plan could not be written. Check that the request says what should change, then retry.';
  return 'Open the last run in the timeline to see where it stopped. A retry picks the task up at that step.';
}
