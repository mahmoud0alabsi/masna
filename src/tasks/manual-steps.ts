// The steps of a plan that agents may not make during the build. A step whose files are all CI
// configuration is prepared by Masna after the pull request opens: the person reads the exact change
// and it is pushed only once they approve it. Every other step stays theirs.

import crypto from 'node:crypto';

export interface ManualStep {
  text: string;
  /** The files Masna may write for it; empty when the step is the person's to do. */
  files: string[];
  /** todo: to be prepared. prepared: waits for the person. done: pushed, or done by them. yours: theirs to do. */
  status: 'todo' | 'prepared' | 'done' | 'yours';
  /** What the person asked to change, or why Masna could not prepare it. */
  note?: string;
  patch?: string;
  /** What each file holds once the step is pushed (null: deleted), and what it held before. */
  contents?: Record<string, string | null>;
  before?: Record<string, string | null>;
  /** Names the prepared version, so an approval is for what the person read. */
  hash?: string;
}

/** Only CI configuration: never the policy, the rules file or anything else an agent may not touch. */
export const preparable = (file: string): boolean => file.startsWith('.github/') && !file.split('/').includes('..') && !file.includes('\\') && !file.endsWith('/');

export function newSteps(limits: { manual: string[]; manualFiles?: string[][]; deletes?: string[] }): ManualStep[] {
  return limits.manual.map((text, i) => {
    const files = limits.manualFiles?.[i] ?? [];
    const ours = files.length > 0 && files.every(preparable);
    return { text, files: ours ? files : [], status: ours ? 'todo' : 'yours' };
  });
}

/** Whether Masna still owes the person a step: until then nothing merges on its own. */
export const stepsPending = (steps: ManualStep[]): boolean => steps.some((s) => s.status === 'todo' || s.status === 'prepared');

export const stepHash = (contents: Record<string, string | null>): string => crypto.createHash('sha256').update(JSON.stringify(contents)).digest('hex').slice(0, 16);

export const manualStepsKey = (taskId: number) => `manual_steps:${taskId}`;
/** Set to the index of the step the task's running fix stage prepares. */
export const stepRunKey = (taskId: number) => `step_run:${taskId}`;
