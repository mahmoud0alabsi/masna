// What the top and the bottom of the task page say: the chip beside the title (whose turn it is),
// the "why it needs you" box, and the one line on the action bar. Each is a sentence or two from
// what the app already knows about the task and its pull request. Pure, so each case is unit-tested.

import type { PrDetail, TaskDetail } from '@api/types.ts';
import type { ChipTone } from './chip.ts';
import { taskOutcome } from './pipeline.ts';
import { prHeading } from './prHeading.ts';
import { prInput, summary, type Seg } from './prStatus.ts';
import { whoMayApprove } from './tasks.ts';

type Detail = Pick<TaskDetail, 'task' | 'pr' | 'runs' | 'tests' | 'need' | 'canApproveHere' | 'approveNote'>;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const sentence = (s: string) => cap(s.trim()).replace(/([^.!?])$/, '$1.');
const AGENT_STATES = new Set(['planning', 'building', 'reviewing', 'fixing']);

/** The chip beside the title: what is asked or what is happening, coloured by who acts. */
export function stateChip(d: Detail): { label: string; tone: ChipTone } {
  const t = d.task;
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
  /** Your turn, or something failed. */
  tone: 'you' | 'bad';
  heading: string;
  /** One or two sentences; parts may be marked as a file, a risk, or good or bad news. */
  lead: Seg[];
  /** A quieter line under it: the rule that decided, who may approve. */
  fine?: string;
  /** With `fine`: a file named in it, shown as code. */
  code?: string;
}

/** "repo:main:.masna/policy.yml" as the file and the branch it was read from. */
export function policyWords(source: string | null | undefined): { file: string; branch: string | null } | null {
  if (!source) return null;
  const m = /^repo:([^:]+):(.+)$/.exec(source);
  return m ? { file: m[2], branch: m[1] } : { file: source, branch: null };
}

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
    const used = t.fixRounds > 0 ? `${t.fixRounds} of ${t.fixGrant} fix rounds used.` : '';
    return { tone: 'bad', heading: 'This task is stuck', lead: [{ text: t.stuckReason ? sentence(t.stuckReason) : 'No reason was recorded.' }], ...(used ? { fine: used } : {}) };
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
  const policy = policyWords(pr?.history[0]?.policySource);
  return { tone: 'you', heading, lead, ...(policy ? { fine: `Decided by {file}${policy.branch ? ` on ${policy.branch}` : ''}.`, code: policy.file } : {}) };
}

export type BarTone = 'you' | 'bad' | 'ok' | 'masna' | 'idle';

/**
 * The action bar's one line, for a task that waits for the person or is stuck; null when nothing is
 * asked of them, and then there is no bar.
 */
export function barLine(d: Detail, pr?: PrDetail | null): { tone: BarTone; text: string } | null {
  const t = d.task;
  if (t.state === 'plan_review') return { tone: 'you', text: d.canApproveHere ? 'The plan waits for your approval.' : d.approveNote || 'The plan waits for approval.' };
  if (t.state === 'test_review') return { tone: 'you', text: 'The tests wait for you. Nothing is built yet.' };
  if (t.state === 'stuck') {
    const out = t.resumeState === 'fixing' && t.fixRounds >= t.fixGrant;
    return { tone: 'bad', text: out ? 'The fix rounds are used up. Retry allows more.' : 'Retry picks it up where it stopped.' };
  }
  const head = prHeading(d as TaskDetail);
  if (!head?.you) return null;
  if (d.pr?.waiting === 'ci_failing') return { tone: 'bad', text: 'CI is failing. It cannot merge until CI passes.' };
  if (!pr) return { tone: 'you', text: head.text };
  const checks = pr.ci === 'passing' ? 'Checks passed.' : pr.ci === 'running' ? 'Checks are still running.' : pr.ci === 'failing' ? 'CI is failing.' : 'No checks reported yet.';
  const branch = pr.branch.fromFork || !pr.branch.name ? '' : ` Merging ${pr.branch.willDelete ? 'deletes' : 'keeps'} the branch.`;
  return { tone: pr.ci === 'passing' ? 'ok' : pr.ci === 'failing' ? 'bad' : 'you', text: `${checks}${branch}` };
}
