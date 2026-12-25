// What the task page says once its PR is open and nothing is running: the chip, and who it waits on.

import type { TaskDetail } from '@api/types.ts';
import type { ChipTone } from './chip.ts';

export interface PrHeading {
  badge: string;
  /** The chip's colour: who acts. */
  tone: ChipTone;
  /** What it waits on, in a sentence. */
  text: string;
  /** The same, in one line, for the card on top of the timeline. */
  card: string;
  you: boolean;
}

export function prHeading(d: TaskDetail): PrHeading | null {
  const n = d.task.prNumber;
  if (d.task.state !== 'pr_open' || !n || d.pr?.state !== 'open' || d.runs.some((r) => !r.endedAt)) return null;
  const passed = d.pr.checksLive && d.pr.checks.length > 0 && d.pr.checks.every((c) => c.state === 'success' || c.state === 'neutral');
  const checks = passed ? 'All checks passed. ' : '';
  switch (d.pr.waiting) {
    case 'needs_you':
      return { badge: 'Review and merge', tone: 'you', text: `${checks}Review it, then merge.`, card: `Waiting for your review on PR #${n}`, you: true };
    case 'approved':
      return { badge: 'Approved', tone: 'masna', text: 'You approved it. Masna merges it once GitHub allows.', card: `PR #${n} is approved and merging`, you: false };
    case 'auto_merging':
      return { badge: 'Merging on its own', tone: 'masna', text: 'Masna merges it once the checks pass.', card: `PR #${n} merges on its own`, you: false };
    case 'ci_failing':
      return { badge: 'CI failing', tone: 'bad', text: 'It cannot merge until CI passes.', card: `CI is failing on PR #${n}`, you: true };
    default:
      return { badge: 'Waiting for checks', tone: 'masna', text: 'The gate has not finished with it yet.', card: `PR #${n} is waiting for its checks`, you: false };
  }
}
