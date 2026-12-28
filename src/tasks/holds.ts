// A task a person paused, or that reached its cost limit: the agent that is running finishes and its
// answer is kept, nothing new starts, and Resume carries on from there.

import type { TaskStore } from './store.ts';

export interface Hold {
  reason: 'paused' | 'cost limit';
  at: string;
  by?: string;
  /** What the task had cost, and the limit it reached, in USD. */
  spent?: number;
  limit?: number;
}

export class HeldError extends Error {}

export const holdKey = (taskId: number) => `hold:${taskId}`;
/** What the task may cost in all, once a person resumed it past the limit. */
export const allowanceKey = (taskId: number) => `allowance:${taskId}`;
/** The agents' answers of a step that was held part way, so resuming does not pay for them twice. */
export const ranKey = (taskId: number) => `ran:${taskId}`;

export interface RanSteps {
  state: string;
  round: number;
  /** Set by Resume: only then is a saved answer used instead of a run. */
  replay: boolean;
  runs: Record<string, { tree: string; output: string }>;
}

/** Set when a person accepted a pull request with blocking findings open: it then waits for them to merge it. */
export const acceptedKey = (project: string, pr: number) => `accepted:${project}:${pr}`;

export async function holdOf(store: TaskStore, taskId: number): Promise<Hold | null> {
  const v = await store.getCursor(holdKey(taskId));
  return v ? (JSON.parse(v) as Hold) : null;
}

export const setHold = (store: TaskStore, taskId: number, hold: Hold | null): Promise<void> => store.setCursor(holdKey(taskId), hold ? JSON.stringify(hold) : '');
