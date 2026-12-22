// What the task's right-hand panel leads with once its PR is open and nothing is running.

import type { TaskDetail } from '@api/types.ts';

export interface PrHeading {
  badge: string;
  cls: string;
  title: string;
  text: string;
  /** The words on the button to the PR page. */
  action: string;
  /** The same, in one line, for the card on top of the timeline. */
  card: string;
  you: boolean;
}

const NEEDS = 'bg-amber/15 text-st-needs';
const WORKING = 'bg-st-working/10 text-st-working';

export function prHeading(d: TaskDetail): PrHeading | null {
  const n = d.task.prNumber;
  if (d.task.state !== 'pr_open' || !n || d.pr?.state !== 'open' || d.runs.some((r) => !r.endedAt)) return null;
  const title = `PR #${n} is open`;
  const passed = d.pr.checksLive && d.pr.checks.length > 0 && d.pr.checks.every((c) => c.state === 'success' || c.state === 'neutral');
  const checks = passed ? 'All checks passed. ' : '';
  switch (d.pr.waiting) {
    case 'needs_you':
      return { badge: 'Ready for your review', cls: NEEDS, title, text: `${checks}Review it, then merge.`, action: 'Review PR', card: `Waiting for your review on PR #${n}`, you: true };
    case 'approved':
      return { badge: 'Approved', cls: WORKING, title, text: 'You approved it. The factory merges it once GitHub allows.', action: 'See PR', card: `PR #${n} is approved and merging`, you: false };
    case 'auto_merging':
      return { badge: 'Merging on its own', cls: WORKING, title, text: 'The factory merges it once the checks pass.', action: 'See PR', card: `PR #${n} merges on its own`, you: false };
    case 'ci_failing':
      return { badge: 'CI failing', cls: 'bg-st-stuck/10 text-st-stuck', title, text: 'It cannot merge until CI passes.', action: 'See PR', card: `CI is failing on PR #${n}`, you: true };
    default:
      return { badge: 'Waiting for checks', cls: WORKING, title, text: 'The gate has not finished with it yet.', action: 'See PR', card: `PR #${n} is waiting for its checks`, you: false };
  }
}
