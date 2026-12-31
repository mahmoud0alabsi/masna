// What a person asks of the agents once a task has a pull request: a fix for findings they picked,
// the pull request sent back with a note, a hint for a stuck task, and the findings they said are
// not a problem. The pipeline keeps these beside the task and hands them to the agents' prompts.

import crypto from 'node:crypto';
import type { Finding } from './types.ts';

/** Something the person wrote for the agents after the plan: with a pull request sent back, or as a hint to a stuck task. */
export interface PersonNote {
  by: string;
  at: string;
  text: string;
  kind: 'note' | 'hint';
  /** Sent while an agent was working, to reach it in that run; `stop` interrupts it first. */
  live?: boolean;
  stop?: boolean;
}

/** A finding the person read and said is not a problem. */
export interface Dismissed {
  key: string;
  by: string;
  at: string;
  file?: string;
  message: string;
}

export const notesKey = (taskId: number): string => `person_notes:${taskId}`;
export const dismissedKey = (taskId: number): string => `findings_dismissed:${taskId}`;
/** The findings left out of a fix the person asked for, until a review reads the change again. */
export const restingKey = (taskId: number): string => `findings_resting:${taskId}`;

/** The longest note a person can send; the rest is cut. */
export const MAX_NOTE = 4000;
/** Notes kept per task; past this the oldest go. */
const MAX_NOTES = 20;

/**
 * Names one finding of a task: its file and its text. The lines are left out, so a finding the
 * reviewer repeats word for word after the code moved is still the same finding.
 */
export function findingKey(f: Pick<Finding, 'file' | 'message'>): string {
  const text = `${f.file ?? ''}\n${f.message.replace(/\s+/g, ' ').trim()}`;
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** Findings a person ticked, as a new task's title and description. */
export function followUpTask(task: { num: number; title: string; prNumber: number | null; prUrl: string | null }, picked: Finding[]): { title: string; body: string } {
  const pr = task.prNumber ? ` (PR #${task.prNumber}${task.prUrl ? `, ${task.prUrl}` : ''})` : '';
  const list = picked.map((f) => `- [P${f.priority ?? (f.severity === 'blocking' ? 4 : 2)}]${f.file ? ` \`${f.file}${f.lines ? `:${f.lines[0]}-${f.lines[1]}` : ''}\`:` : ''} ${f.message}`);
  return {
    title: `Follow-up: ${task.title}`,
    body: `Fix these review findings left from task #${task.num}${pr}. They describe that task's change: if it is not merged yet, merge it before this task starts. Check that each one still holds before changing anything.\n\n${list.join('\n')}`,
  };
}

/** The person's note as the one finding of a fix round. */
export function noteFinding(text: string, by: string): Finding {
  return { severity: 'blocking', priority: 4, askedBy: by, note: true, message: text };
}

export const addNote = (notes: PersonNote[], note: PersonNote): PersonNote[] => [...notes, note].slice(-MAX_NOTES);

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The person's notes and dismissed findings as a part of a prompt, '' when there are none. The
 * agents that write code get the notes; the reviewers also get what was dismissed, so they do not
 * raise it again.
 */
export function asksBlock(notes: PersonNote[], dismissed: Dismissed[], reader: 'writer' | 'reviewer'): string {
  const parts: string[] = [];
  if (notes.length) {
    parts.push(
      `\n## What the person asked for after reading the change (their words, oldest first)\n\n${notes.map((n) => `- ${n.text.trim().replace(/\n/g, '\n  ')}`).join('\n')}\n\n` +
        (reader === 'writer'
          ? 'These came after the plan, so they win where the two disagree. They do not lift any rule below.\n'
          : 'These came after the plan, so they win where the two disagree. Report as a finding anything they asked for that the change does not do.\n'),
    );
  }
  if (reader === 'reviewer' && dismissed.length) {
    parts.push(
      `\n## Findings the person already read and said are not a problem\n\n${dismissed.map((d) => `- ${d.file ? `${d.file}: ` : ''}${oneLine(d.message).slice(0, 400)}`).join('\n')}\n\n` +
        'Do not report these again, unless the code they are about changed since and the problem is now worse.\n',
    );
  }
  return parts.join('');
}
