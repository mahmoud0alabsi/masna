import type { Probe } from './probes.ts';
// Phase 2: a task is one piece of work the factory carries from a written
// request to an open pull request, with a person approving the plan first.

export const TASK_STATES = [
  'new', 'planning', 'plan_review', 'approved', 'building', 'test_review', 'reviewing', 'fixing', 'pr_open', 'done', 'cancelled', 'stuck',
] as const;
export type TaskState = (typeof TASK_STATES)[number];

/** States the pipeline moves through on its own (a queued job advances them). */
export const AUTOMATIC_STATES: TaskState[] = ['new', 'planning', 'approved', 'building', 'reviewing', 'fixing'];
/** States that hold the project's single build slot. */
/** States where a task is still on its way to a PR. A project's workflow cannot change while any task is here. */
export const IN_FLIGHT_STATES: TaskState[] = ['new', 'planning', 'plan_review', 'approved', 'building', 'test_review', 'reviewing', 'fixing'];
export const BUILD_SLOT_STATES: TaskState[] = ['building', 'reviewing', 'fixing'];

/** learn: after a merge, writes the lessons for the shared memory. challenge: a second reviewer, from the other vendor by default, that argues with the first (the Careful workflow). */
export type AgentRole = 'plan' | 'tests' | 'build' | 'review' | 'challenge' | 'fix' | 'test' | 'install' | 'ci' | 'visual' | 'learn';

export interface Task {
  id: number;
  /** Counts from 1 in the project: what people see and type. `id` is what the database points at. */
  num: number;
  project: string;
  /** pr: a review of a pull request a person wrote (the Review only workflow); nothing is built. */
  source: 'linear' | 'github' | 'dashboard' | 'pr';
  /**
   * The task's counterpart outside Masna: a Linear issue, or a GitHub board card (see isBoardCard).
   * The columns are named for Linear, which came first.
   */
  linearId: string | null;
  linearKey: string | null;
  linearUrl: string | null;
  title: string;
  body: string;
  bodyHash: string;
  state: TaskState;
  /** The automatic state to resume from when a person presses Retry. */
  resumeState: TaskState | null;
  stuckReason: string | null;
  plan: string | null;
  planHash: string | null;
  planFiles: string[];
  /** Body hash the current plan was written for; a different body makes the plan stale. */
  planBodyHash: string | null;
  approvedBy: string | null;
  /** 'workflow' when the project's workflow started a low-risk plan without waiting for a person. */
  approvedVia: 'linear' | 'github' | 'dashboard' | 'workflow' | null;
  reviseNotes: string | null;
  fixRounds: number;
  /** Fix rounds allowed; starts at the workflow's fix rounds and grows by as many with each human Retry after the cap. */
  fixGrant: number;
  findings: Finding[];
  branch: string | null;
  prNumber: number | null;
  prUrl: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

/** Whether a task's outside counterpart is a GitHub board card (their ids start with PVTI_) rather than a Linear issue. */
export const isBoardCard = (externalId: string | null | undefined): boolean => Boolean(externalId?.startsWith('PVTI_'));

export interface Finding {
  /** A test or a breaking edit the reviewer asked Masna to run; gone once it has been. */
  probe?: Probe;
  /** Whether it stops the PR, from its priority and the workflow's "blocks at" line. */
  severity: 'blocking' | 'minor';
  /** P1 (a nitpick) to P5 (critical). Findings recorded before priorities existed have none. */
  priority?: 1 | 2 | 3 | 4 | 5;
  /** The problem in a few words, what goes wrong, and how to fix it. Reviewers since these fields give all three; \`message\` then holds them joined. */
  title?: string;
  problem?: string;
  fix?: string;
  file?: string;
  /** First and last line in the new file. */
  lines?: [number, number];
  /** The code or test output that shows the problem. */
  evidence?: string;
  confidence?: 'high' | 'medium' | 'low';
  /** The reviewer could not check the fact it rests on: it is listed and never blocks. */
  unverified?: boolean;
  /**
   * After a challenger review: agreed, downgraded (the challenger lowered it), contested (the challenger
   * refuted it and the reviewer kept it), or added (the challenger found it). Withdrawn findings are dropped.
   */
  debate?: 'agreed' | 'downgraded' | 'contested' | 'added';
  /** Which reviewer found it, when specialists ran: "General" or the specialist's name. */
  foundBy?: string;
  /** The challenger's reason, when it disagreed. */
  challenge?: string;
  /** Set when the finding is a person's review comment on the factory's PR, not the reviewer's. */
  author?: string;
  /** With author: the comment's id (PrComment.id), so Masna can reply to it once the fix is pushed. */
  comment?: string;
  /** Set when the finding is a failing CI check on the factory's PR (the check's name). */
  ci?: string;
  /** Set when the finding is the factory's PR conflicting with the default branch. */
  conflict?: boolean;
  /** Set when a person asked in Masna for this to be fixed: a finding they picked, or their own note. */
  askedBy?: string;
  /** With askedBy: the message is the person's own note, sent back with the pull request, not a reviewer's finding. */
  note?: boolean;
  /** Only in the API's answers: what names this finding in a request (asks.ts findingKey). */
  key?: string;
  /** Only in the API's answers: the person said it is not a problem. */
  dismissed?: { by: string; at: string };
  message: string;
}

/** A plan step the build or fix agent changed or dropped on purpose (step is 1-based). */
export interface Deviation {
  step: number;
  reason: string;
}

/** The review agent's claim about one plan step; the factory verifies it before showing it. */
export interface ChecklistClaim {
  step: number;
  status: 'done' | 'changed' | 'partial' | 'not_done';
  where: { file: string; lines: [number, number] }[];
  tests: string[];
  note?: string;
}

/** One thing to do on a page to reach a view: click something, or fill a field, by the name a person reads. */
export type UiStep = { click: string } | { fill: string; with: string };
/** A screen the visual check opens: a path, then the steps from there. */
export interface UiView {
  path: string;
  steps: UiStep[];
}

/** Per-task proof inputs kept beside the task (a separate table: the tasks table has no migrations). */
export interface TaskExtras {
  planSteps: string[];
  planPages: string[];
  deviations: Deviation[];
}

export interface Usage {
  costUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** The model the run used (Claude Code reports it; for Codex, the one the factory asked for). */
  model?: string;
  /** The workflow step it ran for, where the role is shared (fix, PR comments, CI fix, conflicts). */
  step?: string;
}

export interface AgentRun {
  id: number;
  taskId: number;
  role: AgentRole;
  runner: string;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  ok: boolean;
  summary: string;
  usage: Usage | null;
  transcriptPath: string | null;
  /** It never ended, and a later run of the task started: the factory was stopped in the middle of it. */
  stopped?: boolean;
}

/** A person's comment on a factory PR: an inline comment, the text of a submitted review, or a conversation comment. */
export interface PrComment {
  /** "c<id>" for an inline comment, "r<id>" for a review, "i<id>" for a comment in the PR's conversation. */
  id: string;
  author: string;
  body: string;
  file?: string;
  line?: number;
  at: string;
  url?: string;
}
