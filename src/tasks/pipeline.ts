// The task pipeline: one call to advance() moves a task by exactly one step
// and queues the next step when the new state moves on its own.
//
//   new → planning → plan_review ⇢ (a person approves) → approved → building
//   building/fixing ⇢ test_review (test-first: you approve the tests, or settle a disputed one)
//       → reviewing ⇄ fixing (≤ fixGrant rounds) → pr_open → done
//
//   pr_open ⇄ fixing (CI fails: ≤ ci_fix_rounds pushes of a fix, then stuck for a person); also on
//   your own PRs with fix_own_pr_ci, where the fix goes onto your branch
//
// Agents only ever run inside the sandbox; git and GitHub writes happen here,
// on the host, with tokens the agents never see.

import { lensesFor } from './lenses.ts';
import { hasOpenQuestions } from './open-questions.ts';
import { applyProbe, applyVerdicts, type ProbeRun } from './probes.ts';
import { RunRecorder, runEventsFile } from '../agents/run-log.ts';
import type { RunEventBody, TaskAsks, TaskTests } from '../api/types.ts';
import { BRANCH_PREFIX, MEMORY_FILE, PROOF_BRANCH, RULES_FILE } from '../names.ts';
import { githubAccess, type GitHubAccess, type TokenKind } from '../hosts/identity.ts';
import fs from 'node:fs';
import path from 'node:path';
import { IMAGES_DIR, type AgentResult, type AgentRunner, type ExecResult, type SandboxRun } from '../agents/runner.ts';
import type { AgentInput } from '../agents/runner.ts';
import { buildPrompt, parseDisputes, parsePlanTests, parseTestCases, parseTestCheck, testCheckPrompt, testsPrompt, type TestRules, challengePrompt, ciFixPrompt, conflictPrompt, CI_NOT_FIXABLE, finalCallPrompt, fixPrompt, parseChallenge, parseCommentNotes, parseBlocked, parseDeviations, parsePlanLimits, planLimits, stepPrompt, type PlanLimits, parseFinalCall, lensPrompt, probeFollowUp, probePrompt, parseProbeVerdicts, learnPrompt, parseLessons, parsePlan, parseReview, parseTaskRead, parseViews, planPrompt, planFollowUp, CARRY_ON, fixFollowUp, testsFollowUp, finalCallFollowUp, readTaskPrompt, reviewPrompt, type PastRounds, taskPlan, type ChallengeVerdict, type ReviewScreens } from '../agents/prompts.ts';
import { debateSummary, mergeDebate } from './debate.ts';
import { AGENT_KINDS, AGENT_NAME, isFreeOpenCodeModel } from '../agents/kinds.ts';
import { hasSession, newSessionId, pruneSession, SESSION_MAX_AGE_MS, type SessionTotals, type SessionUse } from '../agents/sessions.ts';
import { webNote } from '../agents/web.ts';
import { diffSnapshotKey, snapshotOf } from './diff-snapshot.ts';
import { agentSettings, enforceSettings, projectWorkspace, stepSetup, workflowOf, yourLogin, type AgentKind, type FactoryConfig, type ProjectConfig } from '../config.ts';

import { blobUrl, commitUrl, proofImageUrl, type GitHubWriter } from '../hosts/github.ts';
import { doneReply, isAcknowledgement, pickedUpReply, threadId } from './pr-feedback.ts';
import type { FailingCheck } from '../hosts/host.ts';
import { DEFAULT_LOCAL_CI_IMAGE, localCiSummary, type LocalCiOptions, type LocalCiResult } from '../ci/local.ts';
import type { ChecksState } from '../types.ts';
import { checklistFindings, commandsFor, testNameIndex, verifyChecklist, type ChecklistRow, type Ran } from '../proof/checklist.ts';
import { changedTests, isTestFile, NOTHING_RAN, nothingRan, parseTestCounts, stripAnsi } from '../proof/receipt.ts';
import { renderProof } from '../proof/render.ts';
import { findingsTable, renderPrBody } from './pr-body.ts';
export { findingsTable } from './pr-body.ts';
import { copyTree, problemText, takeScreenshots, uiTouched, visualFindings, type VisualCheck } from '../proof/screenshots.ts';
import { ProofStore, type Proof, type ProofShot, type Receipt } from '../proof/store.ts';
import type { Workspace } from '../git/workspace.ts';
import type { Outcome } from '../ledger.ts';
import { needsPersonKey } from '../board/sync.ts';
import type { Tracker } from './wiring.ts';
import type { Policy } from '../policy.ts';
import { approveTask, cancelTask, reviseTask, type ApprovalResult } from './actions.ts';
import { addNote, asksBlock, dismissedKey, restingKey, findingKey, MAX_NOTE, noteFinding, notesKey, type Dismissed, type PersonNote } from './asks.ts';
import { carriedOver, emptyLog, findingLogKey, recordRound, roundsBefore, type FindingLog, type LoggedFinding } from './finding-log.ts';
import { addEarlierPlan, earlierPlansKey, lastNote, parseEarlierPlans, replacedWhy } from './earlier-plans.ts';
import { checkApproval, planIsLowRisk, publicName, requiredApprovers, type Actor } from './approvals.ts';
import { hashText, type TaskStore } from './store.ts';
import { manualStepsKey, newSteps, preparable, stepHash, stepRunKey, type ManualStep } from './manual-steps.ts';
import { inTurn } from './in-turn.ts';
import { driftKey, waitFor } from './slots.ts';
import { acceptedKey, allowanceKey, HeldError, holdOf, ranKey, setHold, type Hold, type RanSteps } from './holds.ts';
import { forTask, stopTaskContainers } from '../agents/running.ts';
import { rulesBlock } from '../rules.ts';
import * as lock from './test-lock.ts';
import { emptyTestState, type TestState } from './test-lock.ts';
import { AGENT_CONFIG_PATHS, classifyFindings, locksTests, effortFor, modelFor, PRESET_INFO, type ModelStep } from '../workflow/workflow.ts';
import { actOn, applyOps, effectiveMemory, emptyState, MAX_NOTES, memoryBlock, memorySnapshot, notes, publishMemory, record, restoreMemory, selectNotes, toOps, type MemoryAction, type MemoryOp, type MemoryPrClient, type MemoryState, type Signal } from '../memory.ts';
import { AUTOMATIC_STATES, type AgentRole, type Deviation, type Finding, type PrComment, type Task, type TaskState, type UiView } from './types.ts';

export const RETRY_DELAY_MS = 60_000;
/** The stages whose agent keeps its session between runs. */
type SessionStage = 'plan' | 'tests' | 'build' | 'fix' | 'review';

/** How a run uses its stage's session: `followUp` is all it is told when the session is continued. */
interface Keep {
  stage: SessionStage;
  followUp?: string;
  /** Always a new session, saved for a later run to continue (the reviewer). */
  fresh?: boolean;
  /** Sets up the working copy for the run, once it is known whether the session is continued. */
  prepare?: (resumed: boolean) => Promise<void>;
}
const WRITING: SessionStage[] = ['build', 'fix'];

/** How one step's agent is to be run. */
interface AgentSpec {
  role: AgentRole;
  readOnly: boolean;
  runner: AgentRunner;
  model: string | null | undefined;
  effort: string | null | undefined;
  modelStep: ModelStep;
  images?: { dir: string; files: string[] };
  label: string;
  /** The person's notes the prompt was written with, and the stops an earlier try of it already made. */
  known: Set<string>;
  obeyed: Set<string>;
}

/** What is kept about a stage's saved session: a follow-up continues it only while all of this still holds. */
interface SessionRecord {
  id: string;
  agent: AgentKind;
  model: string | null;
  effort: string | null;
  /** The task's title and text it was started for. */
  about: string;
  /** The working copy as the session's last run left it: its commit and its tree. */
  base: string;
  tree: string;
  at: number;
  /** When the last run was asked: what you said after that, the session has not heard. */
  asked: number;
  totals: SessionTotals;
  /** The last run did not finish. */
  interrupted: boolean;
}

const noteKey = (n: PersonNote): string => `${n.at}|${n.text}`;
const sessionKey = (taskId: number, stage: SessionStage) => `session:${taskId}:${stage}`;

/** Review comments are picked up once the newest one is this old, so a person can finish writing. */
export const FEEDBACK_QUIET_MS = 2 * 60_000;

/** The comment a Review only review keeps on the PR is found again by this. */
export const OWN_REVIEW_MARKER = '<!-- masna:own-pr-review -->';

/** The comment the CI fix loop keeps on the factory's PR is found again by this. */
export const CI_FIX_MARKER = '<!-- masna:ci-fix -->';
/** Lines from the end of each failed CI step's log that the CI fix agent reads. */
export const CI_LOG_LINES = 150;

/** Where the CI fix loop stands for one task: fixes pushed, the head last acted on, and whether it handed the PR over. */
interface CiFixState {
  rounds: number;
  head?: string;
  stuck?: boolean;
  /** The review's findings while CI findings stand in for them, put back when the fix is pushed. */
  review?: Finding[];
}

/** A failing CI check, as a finding the CI fix agent works on. */
export function ciFinding(c: FailingCheck): Finding {
  const what = [c.step ? `step "${c.step}"` : '', c.error ?? ''].filter(Boolean).join(': ');
  return {
    severity: 'blocking', priority: 5, ci: c.name,
    message: `CI check \`${c.name}\` failed${what ? ` (${what})` : ''}${c.url ? ` ${c.url}` : ''}`,
    ...(c.log ? { evidence: c.log } : {}),
  };
}

const isCiFix = (t: Pick<Task, 'findings'>): boolean => t.findings.length > 0 && t.findings.every((f) => f.ci);
const isConflictFix = (t: Pick<Task, 'findings'>): boolean => t.findings.length > 0 && t.findings.every((f) => f.conflict);

const CANCEL_WATCH_MS = 2000;
/** Set anew by each Back to plan, so work started before it stops, in this process or another. */
const droppedKey = (taskId: number): string => `dropped:${taskId}`;
const NOTE_WATCH_MS = 1000;
/** The agents that write, which you can send a note to while they work. Reviewers judge the work and take none. */
const TAKES_NOTES: AgentRole[] = ['plan', 'tests', 'build', 'fix'];
/** A task in one of these states is being written, or is about to be. */
const NOTABLE: TaskState[] = ['new', 'planning', 'approved', 'building', 'fixing'];
const MAX_HINT_ROUNDS = 10;
const ACCEPT_MARKER = '<!-- masna:accepted -->';

const acceptComment = (by: string, open: Finding[]): string =>
  `${ACCEPT_MARKER}\n**Accepted as it is** by ${by.split('@')[0]}. No agent ran after this.\n\n` +
  (open.length ? `Still open:\n${open.map((f) => `- ${f.severity}: ${f.file ? `\`${f.file}\`: ` : ''}${f.message.slice(0, 400)}`).join('\n')}` : 'No findings are open.');

/** The comment the conflict loop keeps on the factory's PR is found again by this. */
export const CONFLICT_MARKER = '<!-- masna:conflict -->';

/** Where conflict resolution stands for one task: merges of the default branch pushed, and whether it handed the PR over. */
interface ConflictState {
  rounds: number;
  stuck?: boolean;
}

const LOCK_FILES: Record<string, string> = {
  'package-lock.json': 'package.json', 'npm-shrinkwrap.json': 'package.json', 'yarn.lock': 'package.json', 'pnpm-lock.yaml': 'package.json',
  'bun.lockb': 'package.json', 'bun.lock': 'package.json', 'Cargo.lock': 'Cargo.toml', 'poetry.lock': 'pyproject.toml', 'uv.lock': 'pyproject.toml',
  'Gemfile.lock': 'Gemfile', 'composer.lock': 'composer.json', 'go.sum': 'go.mod',
};

/** A lock file whose manifest, in the same folder, is in the plan: installing updates it, so it is not drift. */
function lockOfPlanned(file: string, planFiles: string[]): boolean {
  const manifest = LOCK_FILES[path.basename(file)];
  return Boolean(manifest && planFiles.includes(path.posix.join(path.posix.dirname(file), manifest)));
}

/** Files in the working copy that still hold a conflict marker. */
function withMarkers(repo: string, files: string[]): string[] {
  return files.filter((f) => {
    try {
      return /^(<{7}|>{7})( |$)/m.test(fs.readFileSync(path.join(repo, f), 'utf8'));
    } catch {
      return false; // deleted on purpose
    }
  });
}
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Findings as a Markdown table, most severe first. */
/** A person's review comment, as a finding the fix agent works on. */
export function commentFinding(c: PrComment): Finding {
  const where = c.file ? '' : c.id.startsWith('i') ? ' (in the PR conversation)' : ' (on the whole PR)';
  return {
    severity: 'blocking', priority: 4, author: c.author, comment: c.id,
    ...(c.file ? { file: c.file } : {}), ...(c.file && c.line ? { lines: [c.line, c.line] as [number, number] } : {}),
    message: `Review comment from @${c.author}${where}: ${c.body.trim().slice(0, 4000)}`,
  };
}
const MAX_ATTEMPTS = 2;

export interface PipelineDeps {
  /** Stops a task's running agents; by default, their containers. */
  stopAgents?: (taskId: number) => void;
  store: TaskStore;
  cfg: FactoryConfig;
  /** `kind` picks the agent for the challenger; other roles use the project's settings. */
  runnerFor: (p: ProjectConfig, role: AgentRole, kind?: AgentKind) => AgentRunner;
  /** .masna/memory.md on the default branch, or null. */
  loadMemory?: (p: ProjectConfig) => Promise<string | null>;
  /** Your GitHub login: another person's comment teaches nothing without your yes. */
  yourLogin?: (p: ProjectConfig) => string | null;
  /** What writes the memory PR; null without a token that can push. */
  memoryClient?: (p: ProjectConfig) => Promise<MemoryPrClient | null>;
  /** Queues `learn` for a task that just merged. */
  enqueueLearn?: (projectId: string, taskId: number) => Promise<void>;
  sandbox: { available(): Promise<boolean>; run(o: SandboxRun): Promise<ExecResult> };
  workspace: Pick<Workspace, 'fetchPr' | 'clone' | 'reset' | 'diff' | 'commitAll' | 'push' | 'fetchBranch' | 'isAncestor' | 'resetTo' | 'head' | 'treeHash' | 'treeOf' | 'changedSince' | 'restorePaths' | 'publish' | 'pushPrBranch' | 'mergeDefault'>;
  writerFor: (p: ProjectConfig, token: string) => Pick<GitHubWriter, 'createPullRequest' | 'updatePullRequest' | 'setDraft' | 'branchProtected' | 'upsertComment' | 'replyToReviewComment' | 'postComment' | 'resolveReviewThreads'>;
  /** People's comments on a PR (inline, reviews, conversation) that Masna may act on (fix_pr_comments): yours, or writers'. */
  /** `skipped` hears of the comments by other people that Masna leaves alone. */
  prFeedback?: (p: ProjectConfig, pr: number, token: string, skipped?: (others: PrComment[]) => void) => Promise<PrComment[]>;
  /** Why CI failed on a commit, with the end of each failed step's log (the CI fix loop). */
  ciFailures?: (p: ProjectConfig, sha: string) => Promise<FailingCheck[]>;
  /** Runs the repository's CI jobs locally with act (workflow local_ci). */
  localCi?: { available(): Promise<boolean>; ensureImage(image: string, timeoutMs: number): Promise<void>; run(o: LocalCiOptions): Promise<LocalCiResult> };
  /** Current state of a PR on GitHub, for tasks whose outcome the gate has not recorded. */
  prState?: (p: ProjectConfig, pr: number) => Promise<'open' | 'merged' | 'closed'>;
  /** Whether GitHub can merge the PR: false when it conflicts with its base, null while unknown. */
  prMergeable?: (p: ProjectConfig, pr: number) => Promise<boolean | null>;
  trackerFor: (p: ProjectConfig) => Tracker | null;
  /** `defaultBranch` is where new work starts and merges: the project's base branch, or GitHub's default. */
  loadPolicy: (p: ProjectConfig) => Promise<{ policy: Policy; defaultBranch: string }>;
  /** The branch an open pull request targets, which may not be where new work starts. */
  prBase?: (p: ProjectConfig, pr: number) => Promise<string>;
  /** MASNA.md on the default branch, null when there is none (rules.ts). */
  loadRules?: (p: ProjectConfig) => Promise<string | null>;
  enqueue: (taskId: number, delayMs?: number) => Promise<void>;
  /** Judges a PR again: CI may have finished while the task was preparing a manual step. */
  recheckPr?: (projectId: string, pr: number) => Promise<void>;
  log: (m: string) => void;
  /** Where tokens are read from (default: process.env). */
  env?: Record<string, string | undefined>;
  /** How the factory reaches GitHub for a project (default: the factory's App when set up, else the project's token env vars). */
  access?: (p: ProjectConfig) => GitHubAccess;
}

/** What a person's request about a task's pull request came to: the task as it is now, or why it was refused. */
export type AskResult = { ok: true; task: Task } | { ok: false; status: number; reason: string };

/** `next`: no agent that takes notes mid-run is working, so the next one gets it. */
export type NoteResult = { ok: true; task: Task; heard: 'now' | 'next' } | { ok: false; status: number; reason: string };

/** A finding as a ledger event names it: enough to know which one, never its evidence. */
const briefFinding = (f: Finding) => ({
  key: findingKey(f), ...(f.file ? { file: f.file } : {}), ...(f.lines ? { line: f.lines[0] } : {}), ...(f.priority ? { priority: f.priority } : {}),
  severity: f.severity, by: f.debate === 'added' ? 'Challenger' : f.foundBy && f.foundBy !== 'General' ? `${f.foundBy} reviewer` : 'Reviewer',
  message: f.message.replace(/\s+/g, ' ').trim().slice(0, 300),
});

const refuse = (status: number, reason: string): { ok: false; status: number; reason: string } => ({ ok: false, status, reason });

/** A step failed in a way a retry might fix. */
class StepError extends Error {}
/** A step cannot succeed until a person changes something: go straight to stuck. */
class StuckError extends Error {}

/** What one review round may still run, and what came of it. */
interface ProbeBudget {
  left: number;
  ran: number;
  confirmed: number;
  dropped: number;
}

/** What review() gathered for the proof; openPr() pins it to the commit it pushes. */
interface ProofParts {
  receipt: Receipt | null;
  checklist: ChecklistRow[] | null;
  hasSteps: boolean;
  deviations: Deviation[];
  shots: VisualCheck | { error: string } | null;
  /** The repository's CI run locally, for the PR's proof line. Not saved with the proof. */
  localCi?: LocalCiResult | null;
}

const PROOF_COMPACT_MS = 7 * 24 * 3600_000;

/** Lines added or removed in a unified diff, headers left out. */
export function changedLines(patch: string): number {
  let n = 0;
  for (const l of patch.split('\n')) if ((l.startsWith('+') && !l.startsWith('+++')) || (l.startsWith('-') && !l.startsWith('---'))) n++;
  return n;
}

/** Fix rounds a Retry grants after the limit: the workflow's own number, and at least one. */
export const retryRounds = (fixRounds: number): number => Math.max(1, fixRounds);

export function branchName(t: Task): string {
  const slug = t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'task';
  return `${BRANCH_PREFIX}${(t.linearKey ?? String(t.num)).replace(/[^A-Za-z0-9-]/g, '')}-${slug}`;
}

/** What the last review found and proved, to open the pull request from without reviewing again. */
interface SavedReview {
  /** The working copy the review saw. */
  tree: string | null;
  review: { summary: string; purpose?: string; changes?: string[] };
  findings: Finding[];
  parts: ProofParts;
}

const limitsKey = (taskId: number) => `plan_limits:${taskId}`;
/** The next build starts from a clean working copy: an earlier one left its work there. */
const freshBuildKey = (taskId: number) => `fresh_build:${taskId}`;
const lastReviewKey = (taskId: number) => `last_review:${taskId}`;
/** Set when everything that blocked was dismissed: the next review step opens the PR instead. */
const settledKey = (taskId: number) => `findings_settled:${taskId}`;

/** Why a fix round stopped the task, short enough to read at a glance. */
function stopReason(cannot: { finding: Finding; reason: string }[]): string {
  const next = 'Dismiss what is not a problem, give a hint, or press Retry.';
  if (!cannot.length) return `the fix agent changed no code, so another round would end the same way. ${next}`;
  const list = cannot.map((c) => `“${c.finding.message.split('\n')[0].slice(0, 120)}”: ${c.reason.slice(0, 200)}`).join('; ');
  return `the fix agent says ${cannot.length === 1 ? 'a finding' : `${cannot.length} findings`} cannot be fixed: ${list.slice(0, 450)}. ${next}`;
}

function testsWord(cmd: string | null, tooBig: boolean, tests: { ok: boolean; skipped?: string | null }): string {
  if (!cmd) return 'skipped, no test command';
  if (tooBig) return 'skipped, the PR is over the line limit';
  return tests.ok ? (tests.skipped ? `skipped, ${tests.skipped}` : 'passed') : 'failed';
}

/** Writing down lessons is a short job, so it runs on the small model. */
const LEARN_MODEL = 'claude-haiku-5-5';

type Review = ReturnType<typeof parseReview> & { lenses?: string[] };
interface Round {
  tree: string | null;
  log: FindingLog;
  ran: Set<string>;
  /** Reviewer findings of earlier rounds that are still open and not set aside. */
  open: LoggedFinding[];
  past?: PastRounds;
}

export class Pipeline {
  private d: PipelineDeps;
  private busy = new Set<number>();
  /** For each task a step is running on, the Back to plan mark it started under. */
  private dropsSeen = new Map<number, string>();
  /** Per project: tasks take a build place one after another. */
  private starting = new Map<string, Promise<unknown>>();
  /** Per repository: local CI runs one at a time, because act names its containers after the workflow. */
  private localCiRuns = new Map<string, Promise<unknown>>();

  constructor(deps: PipelineDeps) {
    this.d = deps;
  }

  private access(p: ProjectConfig): GitHubAccess {
    return this.d.access ? this.d.access(p) : githubAccess(p, this.d.env ?? process.env);
  }

  /** A token, or null when there is none or it cannot be had (logged); for housekeeping that can wait. */
  private async tokenOrNull(p: ProjectConfig, kind: TokenKind): Promise<string | null> {
    try {
      return (await this.access(p).token(kind)) ?? null;
    } catch (e) {
      this.d.log(`[${p.id}] no GitHub ${kind} token: ${(e as Error).message}`);
      return null;
    }
  }

  /** A token the step cannot go on without: a person has to set it up, so the task stops as stuck. */
  private async tokenOrStuck(p: ProjectConfig, kind: TokenKind): Promise<string> {
    const a = this.access(p);
    let token: string | undefined;
    try {
      token = await a.token(kind);
    } catch (e) {
      throw new StuckError(`Masna cannot reach ${p.repo} on GitHub: ${(e as Error).message}`);
    }
    if (!token) throw new StuckError(`${a.source(kind)} is not set, so Masna cannot ${kind === 'push' ? 'push the branch' : 'read the repository'}`);
    return token;
  }

  private project(task: Task): ProjectConfig {
    const p = this.d.cfg.projects.find((x) => x.id === task.project);
    if (!p) throw new StuckError(`project ${task.project} is no longer configured`);
    if (!p.pipeline) throw new StuckError(`the pipeline is turned off for ${p.id}`);
    return p;
  }

  private dirs(p: ProjectConfig, task: Task) {
    const base = path.join(projectWorkspace(this.d.cfg, p.id), 'tasks', String(task.id));
    return { base, repo: path.join(base, 'repo'), runs: path.join(base, 'runs'), vault: path.join(base, 'locked-tests'), hidden: path.join(base, 'hidden-tests') };
  }

  /** Writes the task's new state to Linear or the board; their trouble never stops the pipeline. */
  private async tellLinear(p: ProjectConfig, task: Task, opts: { plan?: boolean; comment?: string } = {}): Promise<void> {
    try {
      await this.d.trackerFor(p)?.push(task, opts);
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.num}: tracker update failed: ${(e as Error).message}`);
    }
  }

  private agentCalls = new Map<number, Map<string, number>>();
  /** For each task with a working agent that takes notes: passes on the ones waiting. */
  private listening = new Map<number, (note: string) => Promise<boolean>>();
  /** Notes are saved one after another, so two sent together are both kept. */
  private saving: Promise<unknown> = Promise.resolve();

  private async moved(p: ProjectConfig, task: Task | null, opts: { plan?: boolean; comment?: string } = {}): Promise<Task | null> {
    // A task that now waits for a person has nothing to pause.
    if (task && !AUTOMATIC_STATES.includes(task.state) && (await holdOf(this.d.store, task.id))) await setHold(this.d.store, task.id, null);
    if (!task) return null;
    await this.tellLinear(p, task, opts);
    if (AUTOMATIC_STATES.includes(task.state)) await this.d.enqueue(task.id, 0);
    return task.state === 'pr_open' ? this.nextStep(p, task) : task;
  }

  /** Moves the task forward by one step. Safe to call any number of times. */
  async advance(taskId: number): Promise<void> {
    if (this.busy.has(taskId)) return; // another worker in this process is already on it
    this.busy.add(taskId);
    try {
      const task = await this.d.store.get(taskId);
      if (!task || !AUTOMATIC_STATES.includes(task.state)) return;
      if (await holdOf(this.d.store, taskId)) return;
      let p: ProjectConfig;
      try {
        p = this.project(task);
      } catch (e) {
        this.d.log(`[${task.project}] task ${task.num}: ${(e as Error).message}`);
        return;
      }
      try {
        this.agentCalls.set(taskId, new Map());
        this.dropsSeen.set(taskId, await this.dropMark(taskId));
        await forTask(taskId, () => this.step(p, task));
        if (await this.d.store.getCursor(ranKey(taskId))) await this.d.store.setCursor(ranKey(taskId), '');
      } catch (e) {
        if (!(e instanceof HeldError) && !(await this.wasDropped(taskId))) await this.fail(p, task, e as Error);
      }
      // Approved again while the dropped work was still ending: that queue entry found the task busy.
      if (await this.wasDropped(taskId)) {
        const now = await this.d.store.get(taskId);
        if (now && AUTOMATIC_STATES.includes(now.state)) await this.d.enqueue(taskId, 0);
      }
    } finally {
      this.dropsSeen.delete(taskId);
      this.busy.delete(taskId);
    }
  }

  private async step(p: ProjectConfig, task: Task): Promise<void> {
    const s = this.d.store;
    switch (task.state) {
      case 'new': {
        if (task.source === 'pr') {
          await this.moved(p, await s.transition(task.id, ['new'], 'reviewing', { attempts: 0 }, { type: 'task.reviewing', payload: { pr: task.prNumber } }));
          return;
        }
        let t = task;
        if (t.source === 'dashboard' && !t.linearId) {
          try {
            t = (await this.d.trackerFor(p)?.createFor(t)) ?? t;
          } catch (e) {
            this.d.log(`[${p.id}] task ${t.num}: could not create the Linear issue or board card: ${(e as Error).message}`);
          }
        }
        await this.moved(p, await s.transition(t.id, ['new'], 'planning', { attempts: 0 }, { type: 'task.planning' }));
        return;
      }
      case 'planning':
        return this.plan(p, task);
      case 'approved':
        // In turn: two tasks asked at the same moment must not both take the last place.
        return inTurn(this.starting, p.id, async () => {
          if (await waitFor(s, p, task)) {
            await this.d.enqueue(task.id, RETRY_DELAY_MS);
            return;
          }
          await this.moved(p, await s.transition(task.id, ['approved'], 'building', { attempts: 0 }, { type: 'task.building' }));
        });
      case 'building':
        return this.build(p, task);
      case 'reviewing':
        return this.review(p, task);
      case 'fixing':
        return this.fix(p, task);
    }
  }

  private async requireDocker(): Promise<void> {
    if (!(await this.d.sandbox.available())) throw new StuckError('Docker is not available. Start Docker, then press Retry.');
  }

  private timedOutHint(p: ProjectConfig): string {
    return `Stopped after ${agentSettings(p).timeoutMinutes} minutes. To allow longer, raise the project's time limit (agent.timeout_minutes).`;
  }

  private timeoutMs(p: ProjectConfig): number {
    return agentSettings(p).timeoutMinutes * 60_000;
  }

  /** Runs one agent, records the run, returns its output, throws StepError when it fails. */
  private async agent(p: ProjectConfig, task: Task, role: AgentRole, prompt: string, readOnly: boolean, kind?: AgentKind, step?: ModelStep, images?: { dir: string; files: string[] }, label = '', keep?: Keep): Promise<string> {
    const { repo, runs } = this.dirs(p, task);
    // Which of this step's agent runs this is, so a resumed step finds the answers it already has.
    const calls = this.agentCalls.get(task.id) ?? new Map<string, number>();
    const name = `${role}|${label}|${kind ?? ''}`;
    calls.set(name, (calls.get(name) ?? 0) + 1);
    const call = `${name}|${calls.get(name)}`;
    // What you had sent when this step was asked is in its prompt; anything later is passed on live.
    const sentBefore = await this.personNotes(task.id);
    const known = new Set(sentBefore.map(noteKey));
    // A run that could not continue its session is run again, and is not stopped a second time.
    const obeyed = new Set<string>();
    const saved = await this.savedRuns(task);
    const before = saved.replay ? saved.runs[call] : undefined;
    if (before && before.tree === (await this.d.workspace.treeHash(repo).catch(() => ''))) return before.output;
    await this.mayStart(task);
    // Agent and model come from the workflow the task started with.
    const modelStep: ModelStep = step ?? (role === 'plan' || role === 'tests' || role === 'build' || role === 'review' || role === 'challenge' ? role : 'fix');
    const { settings } = await this.d.store.workflow(task.id);
    const setup = stepSetup(p, settings, modelStep);
    const runner = this.d.runnerFor(p, role, kind ?? setup.kind);
    // A stand-in (the challenger without its key) gets the step's model only if it can run it.
    const model = !kind || kind === setup.kind ? setup.model : modelFor(settings.models, modelStep, kind);
    const effort = !kind || kind === setup.kind ? setup.effort : effortFor(settings.efforts, modelStep, kind);
    // Read before the run is recorded: when GitHub cannot say what the rules are, the step is tried again
    // rather than run, or reviewed, without them. A specialist reviewer keeps to its one subject.
    const rules = await this.d.loadRules?.(p);
    // Notes are hints, so GitHub not answering never holds a step back. A specialist reviewer goes without.
    if (settings.memory && !label) {
      const repoNotes = await this.d.loadMemory?.(p).catch(() => null);
      const memory = effectiveMemory(repoNotes ?? null, await this.memoryState(p.id));
      const selected = memory ? selectNotes(memory, task.planFiles ?? []) : '';
      if (selected) prompt = memoryBlock(selected) + prompt;
    }
    // The planner and the test writer are not otherwise told what you sent an agent after the plan.
    if (role === 'plan' || role === 'tests') {
      const sent = sentBefore.filter((n) => n.live);
      if (sent.length) prompt = `${prompt}\n${asksBlock(sent, [], 'writer')}`;
    }
    if (rules) prompt = rulesBlock(rules, (role === 'review' || role === 'challenge') && !label) + prompt;
    const spec: AgentSpec = { role, readOnly, runner, model, effort, modelStep, images, label, known, obeyed };
    const kind_ = AGENT_KINDS.find((k) => k === runner.name);
    let session = keep && kind_ ? await this.openSession(p, task, kind_, model ?? null, effort ?? null, keep) : null;
    await keep?.prepare?.(Boolean(session?.use.resume));
    // A continued session is told only what is new, so what you said since it last ran goes with that.
    if (session?.use.resume) {
      const told = session.prompt!;
      const said = sentBefore.filter((n) => Date.parse(n.at) > session!.since && !told.includes(n.text));
      if (said.length) session.prompt = `${told}\n${asksBlock(said, [], 'writer')}`;
    }
    let r = await this.runOnce(p, task, spec, session?.prompt ?? prompt, session?.use);
    if (session) await this.closeSession(p, task, session, r.result);
    // A session that cannot be continued costs one run, not one of the task's attempts.
    if (session?.use.resume && !r.result.ok && !r.result.timedOut) {
      await this.forgetSession(p, task, keep!.stage);
      await this.mayStart(task);
      session = await this.openSession(p, task, kind_!, model ?? null, effort ?? null, keep!);
      await keep!.prepare?.(false);
      r = await this.runOnce(p, task, spec, prompt, session.use);
      await this.closeSession(p, task, session, r.result);
    }
    if (!r.result.ok) throw new StepError(`${role} agent ${r.result.timedOut ? 'timed out' : 'failed'}: ${r.summary.slice(0, 300)}${r.result.timedOut ? ` ${this.timedOutHint(p)}` : ''}`);
    const output = r.result.output;
    const ran = await this.savedRuns(task);
    ran.runs[call] = { tree: await this.d.workspace.treeHash(repo).catch(() => ''), output };
    await this.d.store.setCursor(ranKey(task.id), JSON.stringify(ran));
    return output;
  }

  /** One agent run in the sandbox, recorded. */
  private async runOnce(p: ProjectConfig, task: Task, spec: AgentSpec, prompt: string, session?: SessionUse): Promise<{ result: AgentResult; summary: string }> {
    const { repo, runs } = this.dirs(p, task);
    const { role, readOnly, runner, model, effort, modelStep, images, label, known, obeyed } = spec;
    const runId = await this.d.store.startRun({ taskId: task.id, role, runner: runner.name, startedAt: new Date().toISOString(), summary: label });
    // What the agent does, saved as it happens so the dashboard can show it.
    const events = new RunRecorder(runEventsFile(runs, runId));
    events?.add({ type: 'prompt', text: session?.resume ? `(Continuing this stage's earlier session.)\n\n${prompt}` : prompt });
    let ended = false;
    const onEvent = (e: RunEventBody) => {
      if (e.type === 'result') ended = true;
      events?.add(e);
    };
    await this.holdLock(p, task);
    const locked = readOnly ? [] : lock.lockMounts(repo, Object.keys((await this.testState(task.id)).files));
    const kept = readOnly ? undefined : memorySnapshot(repo);
    // Cancel may come from another process (`masna task cancel`), so the task is watched while the agent works.
    const watch = setInterval(() => {
      void (async () => {
        if ((await this.d.store.get(task.id))?.state === 'cancelled' || (await this.wasDropped(task.id))) this.stopAgents(task.id);
      })().catch(() => {});
    }, CANCEL_WATCH_MS);
    watch.unref?.();
    const notes = TAKES_NOTES.includes(role) ? this.noteCarrier(p, task, known, obeyed, events) : null;
    // The project's say as it is now, not as the task started with: it is about this computer's safety.
    const { webAccess, webSites } = workflowOf(p).settings;
    const web = readOnly ? { any: webAccess === 'any', sites: webSites } : undefined;
    const r = await runner.run({ role, prompt: web ? prompt + webNote(web, runner.name === 'claude-code') : prompt, ...(web ? { web } : {}), workdir: repo, timeoutMs: this.timeoutMs(p), readOnly, model, effort, onEvent, ...(images ? { images } : {}), ...(locked.length ? { locked } : {}), ...(session ? { session } : {}), ...(notes ? { live: notes.connect } : {}) }).finally(() => {
      clearInterval(watch);
      notes?.close();
    });
    // One that came too late, or for an agent that takes none mid-run, is in the next agent's prompt.
    if (notes && (await notes.pending()).length) await this.d.store.ledger.recordEvent(p.id, 'task.note_missed', { task: task.id });
    await this.holdLock(p, task);
    if (restoreMemory(repo, kept)) this.d.log(`[${p.id}] task ${task.num}: put ${MEMORY_FILE} back; only the memory pull request changes it`);
    if (r.timedOut) events?.add({ type: 'error', text: `Stopped: it ran past the ${agentSettings(p).timeoutMinutes} minute limit.` });
    else if (!r.ok && !ended) events?.add({ type: 'error', text: r.output.slice(0, 2000) });
    const usage = r.usage || model || modelStep !== role ? { ...(r.usage ?? {}), ...(model && !r.usage?.model ? { model } : {}), ...(modelStep !== role ? { step: modelStep } : {}) } : null;
    fs.mkdirSync(runs, { recursive: true });
    const transcript = path.join(runs, `${runId}-${role}.log`);
    fs.writeFileSync(transcript, `${prompt}\n\n===== output =====\n${r.raw}`);
    const summary = `${label}${r.timedOut ? `timed out after ${agentSettings(p).timeoutMinutes} min` : r.output}`.slice(0, 500);
    await this.d.store.finishRun(runId, { exitCode: r.exitCode, ok: r.ok, summary, usage, transcriptPath: transcript, limits: r.limits });
    if ((await this.d.store.get(task.id))?.state === 'cancelled') throw new HeldError('the task was cancelled');
    if (await this.wasDropped(task.id)) throw new HeldError('the task went back to its plan');
    return { result: r, summary };
  }

  /** Passes what you send a task's working agent on to it, from this process or another. */
  private noteCarrier(p: ProjectConfig, task: Task, known: Set<string>, obeyed: Set<string>, events: RunRecorder | null) {
    let agent: AgentInput | null = null;
    const told = new Set<string>();
    const pending = async () => (await this.personNotes(task.id)).filter((n) => n.live && !known.has(noteKey(n)) && !told.has(noteKey(n)));
    // One delivery at a time, so a note is not sent twice.
    let turn: Promise<void> = Promise.resolve();
    const deliver = () => (turn = turn.then(async () => {
      for (const n of agent ? await pending() : []) {
        const stop = Boolean(n.stop) && !obeyed.has(noteKey(n));
        if (!agent?.send(n.text, stop)) return;
        told.add(noteKey(n));
        if (stop) obeyed.add(noteKey(n));
        events?.add({ type: 'prompt', text: `${stop ? '(You stopped the agent.)' : '(Your note.)'}\n\n${n.text}` });
        await this.d.store.ledger.recordEvent(p.id, 'task.note_delivered', { task: task.id, stop });
      }
    }).catch((e) => this.d.log(`[${p.id}] task ${task.num}: a note was not passed on: ${(e as Error).message}`)));
    let timer: NodeJS.Timeout | undefined;
    return {
      connect: (input: AgentInput) => {
        agent = input;
        this.listening.set(task.id, async (note) => (await deliver(), told.has(note)));
        clearInterval(timer);
        timer = setInterval(() => void deliver(), NOTE_WATCH_MS);
        timer.unref?.();
        void deliver();
      },
      pending: async () => (await turn, pending()),
      close: () => {
        clearInterval(timer);
        agent = null;
        this.listening.delete(task.id);
      },
    };
  }

  private sessionDir(p: ProjectConfig, task: Task, stage: SessionStage): string {
    return path.join(this.dirs(p, task).base, 'sessions', stage);
  }

  private async sessionRecord(taskId: number, stage: SessionStage): Promise<SessionRecord | null> {
    const v = await this.d.store.getCursor(sessionKey(taskId, stage));
    return v ? (JSON.parse(v) as SessionRecord) : null;
  }

  private async forgetSession(p: ProjectConfig, task: Task, stage: SessionStage): Promise<void> {
    fs.rmSync(this.sessionDir(p, task, stage), { recursive: true, force: true });
    await this.d.store.setCursor(sessionKey(task.id, stage), '');
  }

  /**
   * The session this run of a stage works in: the saved one while it is still safe to continue, with
   * what to say to it, or else a new one, which gets the full prompt. It is noted before the run, so a
   * run that is killed can be continued.
   */
  private async openSession(p: ProjectConfig, task: Task, agent: AgentKind, model: string | null, effort: string | null, keep: Keep) {
    const { repo } = this.dirs(p, task);
    const dir = this.sessionDir(p, task, keep.stage);
    const at = Date.now();
    // A writer's work follows the plan; the planner's own plan is what its follow-ups change.
    const about = hashText(`${task.title}\n${task.body}\n${keep.stage === 'plan' ? '' : (task.planHash ?? '')}`);
    const base = await this.d.workspace.head(repo).catch(() => '');
    const tree = await this.d.workspace.treeHash(repo).catch(() => '');
    const saved = await this.sessionRecord(task.id, keep.stage);
    let prompt: string | undefined;
    // The planner also needs the same commit: a plan is made on the default branch as it is. The test
    // writer is asked again after others changed the code, and is told to look; the rest are not.
    if (!keep.fresh && saved && saved.agent === agent && saved.model === model && saved.effort === effort && saved.about === about && at - saved.at < SESSION_MAX_AGE_MS && base && (keep.stage !== 'plan' || saved.base === base) && (keep.stage === 'tests' || (tree && saved.tree === tree))) {
      pruneSession(agent, dir);
      if (hasSession(agent, dir, saved.id)) prompt = saved.interrupted ? [CARRY_ON, ...(keep.followUp ? [keep.followUp] : [])].join('\n\n') : keep.followUp;
    }
    const resume = prompt !== undefined;
    if (!resume) fs.rmSync(dir, { recursive: true, force: true });
    const record: SessionRecord = { id: resume ? saved!.id : newSessionId(agent), agent, model, effort, about, base, tree, at, asked: at, totals: resume ? saved!.totals : {}, interrupted: true };
    const write = () => this.d.store.setCursor(sessionKey(task.id, keep.stage), JSON.stringify(record));
    await write();
    let noted: Promise<void> = Promise.resolve();
    const use: SessionUse = { dir, id: record.id, resume, prior: record.totals, onId: (id) => ((record.id = id), void (noted = write())) };
    return { use, prompt, since: saved?.asked ?? 0, record, write: async () => (await noted, write()) };
  }

  /**
   * What Masna itself changes in the working copy (an install or test run, a file it puts back) does not
   * make a writer's session stale: one that had the copy as it was before has it as it is after.
   */
  private async followTree<T>(p: ProjectConfig, task: Task, step: () => Promise<T>): Promise<T> {
    const { repo } = this.dirs(p, task);
    const saved: [SessionStage, SessionRecord][] = [];
    for (const stage of WRITING) {
      const record = await this.sessionRecord(task.id, stage);
      if (record) saved.push([stage, record]);
    }
    const before = saved.length ? await this.d.workspace.treeHash(repo).catch(() => '') : '';
    const result = await step();
    const after = before ? await this.d.workspace.treeHash(repo).catch(() => '') : '';
    if (after && after !== before) {
      for (const [stage, record] of saved) {
        if (record.tree === before) await this.d.store.setCursor(sessionKey(task.id, stage), JSON.stringify({ ...record, tree: after }));
      }
    }
    return result;
  }

  private async closeSession(p: ProjectConfig, task: Task, session: Awaited<ReturnType<Pipeline['openSession']>>, r: AgentResult): Promise<void> {
    const { record } = session;
    record.at = Date.now();
    record.totals = r.sessionTotals ?? record.totals; // a run that failed cost something too
    if (r.ok) record.interrupted = false;
    // Also after a timeout: the files a stopped writer had changed are where it left them.
    record.tree = await this.d.workspace.treeHash(this.dirs(p, task).repo).catch(() => '');
    await session.write();
  }

  /** Saved sessions are only of use to a task that is still being worked on. */
  async sweepSessions(): Promise<void> {
    for (const p of this.d.cfg.projects.filter((x) => x.pipeline)) {
      const tasks = path.join(projectWorkspace(this.d.cfg, p.id), 'tasks');
      for (const id of fs.existsSync(tasks) ? fs.readdirSync(tasks) : []) {
        const dir = path.join(tasks, id, 'sessions');
        if (!fs.existsSync(dir)) continue;
        const task = await this.d.store.get(Number(id));
        if (!task || task.state === 'done' || task.state === 'cancelled') this.dropSessions(p, Number(id));
      }
    }
  }

  private dropSessions(p: ProjectConfig, taskId: number): void {
    fs.rmSync(path.join(projectWorkspace(this.d.cfg, p.id), 'tasks', String(taskId), 'sessions'), { recursive: true, force: true });
  }

  private stopAgents(taskId: number): void {
    (this.d.stopAgents ?? stopTaskContainers)(taskId);
  }

  private async savedRuns(task: Task): Promise<RanSteps> {
    const raw = await this.d.store.getCursor(ranKey(task.id));
    const ran: RanSteps | null = raw ? JSON.parse(raw) : null;
    return ran && ran.state === task.state && ran.round === task.fixRounds ? ran : { state: task.state, round: task.fixRounds, replay: false, runs: {} };
  }

  private async dropMark(taskId: number): Promise<string> {
    return (await this.d.store.getCursor(droppedKey(taskId))) || '';
  }

  /** True when the task went back to its plan since this process started the step it is on. */
  private async wasDropped(taskId: number): Promise<boolean> {
    const seen = this.dropsSeen.get(taskId);
    return seen !== undefined && seen !== (await this.dropMark(taskId));
  }

  /** Throws when no new agent may start: the task is cancelled, paused or back at its plan, or it has cost its limit. */
  private async mayStart(task: Task): Promise<void> {
    if ((await this.d.store.get(task.id))?.state === 'cancelled') throw new HeldError('the task was cancelled');
    if (await this.wasDropped(task.id)) throw new HeldError('the task went back to its plan');
    if (await holdOf(this.d.store, task.id)) throw new HeldError('the task is paused');
    const limit = (await this.d.store.workflow(task.id)).settings.maxTaskCost;
    if (limit === null) return;
    const spent = await this.spent(task.id);
    if (spent < Number((await this.d.store.getCursor(allowanceKey(task.id))) || limit)) return;
    await this.hold(task, { reason: 'cost limit', at: new Date().toISOString(), spent, limit });
    throw new HeldError('the task reached its cost limit');
  }

  /** What the task's agent runs have cost, in USD. A model with no known price counts as nothing. */
  private async spent(taskId: number): Promise<number> {
    const r = (await this.d.store.db.query<{ usd: number | null }>('SELECT SUM(usd) AS usd FROM spend WHERE task_id = $1', [taskId]))[0];
    return Math.round(Number(r?.usd ?? 0) * 1e6) / 1e6;
  }

  private async hold(task: Task, hold: Hold): Promise<void> {
    await setHold(this.d.store, task.id, hold);
    await this.d.store.ledger.recordEvent(task.project, 'task.paused', { task: task.id, reason: hold.reason, ...(hold.by ? { by: hold.by } : {}), ...(hold.spent !== undefined ? { spent: hold.spent, limit: hold.limit } : {}) });
  }

  holdFor(taskId: number): Promise<Hold | null> {
    return holdOf(this.d.store, taskId);
  }

  async pause(taskId: number, by: string): Promise<AskResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return refuse(404, 'No such task.');
    if (!AUTOMATIC_STATES.includes(task.state)) return refuse(409, 'No agent is working on this task, so there is nothing to pause.');
    if (!(await this.holdFor(taskId))) await this.hold(task, { reason: 'paused', at: new Date().toISOString(), by });
    return { ok: true, task };
  }

  /** Carries on where the task was held. Past a cost limit, this allows as much as the limit again. */
  async resume(taskId: number, by: string): Promise<AskResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return refuse(404, 'No such task.');
    const held = await this.holdFor(taskId);
    if (!held) return refuse(409, 'The task is not paused.');
    if (held.reason === 'cost limit') await this.d.store.setCursor(allowanceKey(taskId), String((held.spent ?? 0) + (held.limit ?? 0)));
    const ran = await this.savedRuns(task);
    if (Object.keys(ran.runs).length) await this.d.store.setCursor(ranKey(taskId), JSON.stringify({ ...ran, replay: true }));
    await setHold(this.d.store, taskId, null);
    await this.d.store.ledger.recordEvent(task.project, 'task.resumed', { task: task.id, by });
    await this.d.enqueue(taskId, 0);
    return { ok: true, task };
  }

  /**
   * "Accept and finish" on a stuck task: its pull request is readied as it is, saying what is still
   * open, with no agent run.
   */
  async accept(taskId: number, actor: Actor): Promise<AskResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return refuse(404, 'No such task.');
    if (task.state !== 'stuck') return refuse(409, `The task is ${task.state.replace('_', ' ')}. Only a stuck task can be accepted as it is.`);
    if (task.source === 'pr') return refuse(409, 'Masna did not open this pull request.');
    const p = this.project(task);
    const policy = await this.policyFor(p);
    if ('error' in policy) return refuse(409, `Masna ${policy.error}.`);
    const check = checkApproval(policy, task.planFiles, actor);
    if (!check.ok) return refuse(403, check.need.length ? `Only ${check.need.join(' or ')} can accept this task: its plan needs their approval.` : 'Masna could not tell who is asking.');
    const stored = await this.d.store.getCursor(lastReviewKey(task.id));
    const last: SavedReview | null = stored ? JSON.parse(stored) : null;
    if (!task.prNumber && !last) return refuse(409, 'This task has no pull request and nothing reviewed to open one with. Retry it, or cancel it.');
    const all = await this.d.store.allFindings(task);
    const open = await this.standing(task.id, all);
    let pr: Pick<Task, 'branch' | 'prNumber' | 'prUrl'>;
    try {
      const reviewed = last?.tree && fs.existsSync(this.dirs(p, task).repo) && (await this.d.workspace.treeHash(this.dirs(p, task).repo)) === last.tree;
      // A step that failed part way can leave half a change behind: then the pull request keeps what it has.
      if (!task.prNumber || reviewed) pr = await this.openPr(p, task, false, last!.review, open, last!.parts);
      else {
        const token = await this.tokenOrStuck(p, 'push');
        await this.d.writerFor(p, token).setDraft(task.prNumber, false);
        pr = { branch: task.branch, prNumber: task.prNumber, prUrl: task.prUrl };
      }
      await this.d.writerFor(p, await this.tokenOrStuck(p, 'push')).upsertComment(pr.prNumber!, ACCEPT_MARKER, acceptComment(check.who, open));
    } catch (e) {
      return refuse(502, `Masna could not ready the pull request: ${(e as Error).message.slice(0, 300)}`);
    }
    if (open.some((f) => f.severity === 'blocking')) await this.d.store.setCursor(acceptedKey(task.project, pr.prNumber!), '1');
    const t = await this.d.store.transition(task.id, ['stuck'], 'pr_open', { ...pr, findings: all, stuckReason: null, resumeState: null, attempts: 0 }, {
      type: 'task.accepted',
      payload: { by: check.who, pr: pr.prNumber, open: open.length },
    });
    if (!t) return refuse(409, 'The task changed while you asked. Reload and try again.');
    await this.moved(p, t);
    return { ok: true, task: t };
  }


  /**
   * The repository's own CI jobs, run locally with act before the PR (workflow local_ci). Never stops
   * the task on its own: when act is missing or cannot run, the PR says so and GitHub CI decides.
   */
  private async runLocalCi(p: ProjectConfig, task: Task, repo: string, base: string | null): Promise<LocalCiResult> {
    const lc = this.d.localCi;
    const runId = await this.d.store.startRun({ taskId: task.id, role: 'ci', runner: 'act', startedAt: new Date().toISOString() });
    let result: LocalCiResult;
    try {
      if (!lc || !(await lc.available())) result = { jobs: [], note: 'Docker is not running, and act runs in a container' };
      else if (!base) result = { jobs: [], note: 'the commit the task started from is not known' };
      else {
        const env = this.d.env ?? process.env;
        const image = env.MASNA_LOCAL_CI_IMAGE || DEFAULT_LOCAL_CI_IMAGE;
        await lc.ensureImage(image, this.timeoutMs(p));
        result = await inTurn(this.localCiRuns, p.repo, () => lc.run({ repo, base, workdir: path.join(this.dirs(p, task).base, 'local-ci'), checks: enforceSettings(p).ciChecks, image, timeoutMs: this.timeoutMs(p) }));
      }
    } catch (e) {
      result = { jobs: [], note: `it could not run: ${(e as Error).message.slice(0, 300)}` };
    }
    const failed = result.jobs.filter((j) => j.ok === false);
    await this.d.store.finishRun(runId, { exitCode: failed.length ? 1 : 0, ok: !failed.length, summary: localCiSummary(result).slice(0, 500), usage: null, transcriptPath: null });
    await this.d.store.ledger.recordEvent(p.id, 'task.local_ci', {
      task: task.id, note: result.note ?? null, jobs: result.jobs.map((j) => ({ name: j.name, ok: j.ok, seconds: j.seconds ?? null, skipped: j.skipped ?? null, step: j.step ?? null })),
    });
    return result;
  }

  /** Runs a repo command (install/test) in the sandbox and records it. */
  /** `record: false` leaves it out of the task's runs: the test writer's own checks, where a failure is the expected result. */
  private async command(p: ProjectConfig, task: Task, role: 'install' | 'test', cmd: string, pipeline: Policy['pipeline'], record = true): Promise<{ ok: boolean; output: string; code: number; skipped?: string | null }> {
    const runId = record ? await this.d.store.startRun({ taskId: task.id, role, runner: 'docker', startedAt: new Date().toISOString() }) : null;
    const { repo } = this.dirs(p, task);
    const r = await this.followTree(p, task, async () => {
      await this.holdLock(p, task);
      const state = await this.testState(task.id);
      const mounts = lock.lockMounts(repo, [...Object.keys(state.files), ...Object.keys(state.hidden)]);
      const ran = await this.d.sandbox.run({ workdir: repo, command: ['sh', '-c', cmd], env: pipeline.env ?? {}, timeoutMs: this.timeoutMs(p), network: true, ...(mounts.length ? { mounts } : {}), ...(pipeline.services ? { services: pipeline.services } : {}) });
      await this.holdLock(p, task);
      return ran;
    });
    const output = `${stripAnsi(`${r.stdout}\n${r.stderr}`).trim()}${r.timedOut ? `\n${this.timedOutHint(p)}` : ''}`.trim();
    const ok = r.code === 0 && !r.timedOut;
    // Not the change's fault, so no agent is sent to fix it.
    if (r.unavailable) {
      if (runId !== null) await this.d.store.finishRun(runId, { exitCode: r.code, ok: false, summary: output.slice(-500), usage: null, transcriptPath: null });
      throw new StepError(r.unavailable);
    }
    const skipped = role === 'test' && ok ? nothingRan(output) : null;
    if (runId !== null) await this.d.store.finishRun(runId, { exitCode: r.code, ok, summary: skipped ? `${NOTHING_RAN}${skipped}` : output.slice(-500), usage: null, transcriptPath: null });
    return { ok, output, code: r.code, skipped };
  }

  /** Puts on the task that the tests were skipped and why, so no screen reads the silence as a pass. */
  private async skippedTests(task: Task, reason: string): Promise<void> {
    const runId = await this.d.store.startRun({ taskId: task.id, role: 'test', runner: 'docker', startedAt: new Date().toISOString() });
    await this.d.store.finishRun(runId, { exitCode: 0, ok: true, summary: `${NOTHING_RAN}${reason}`, usage: null, transcriptPath: null });
  }

  private async plan(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    const { defaultBranch } = await this.d.loadPolicy(p);
    const { repo } = this.dirs(p, task);
    // The planner's session is about this working copy, so the copy stays while the branch has not moved.
    if (!(await this.plannerCopyCurrent(p, task, repo, defaultBranch))) {
      fs.rmSync(repo, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(repo), { recursive: true });
      await this.d.workspace.clone({ apiUrl: p.apiUrl, repo: p.repo, branch: defaultBranch, token: (await this.tokenOrNull(p, 'read')) ?? undefined, dir: repo });
    }
    // The proof diffs against this, so later rounds (adopted commits, a committed draft) still show the whole change.
    await this.proofStep(p, task, 'base commit', async () => this.d.store.setCursor(`proof_base:${task.id}`, await this.d.workspace.head(repo)), undefined);
    const { settings } = await this.d.store.workflow(task.id);
    if (settings.planMode === 'off') return this.skipPlan(p, task);
    if (p.installBeforePlan) await this.installForPlan(p, task);
    if (settings.planMode === 'task') return this.readTask(p, task, repo);
    const output = await this.agent(p, task, 'plan', planPrompt(task, task.reviseNotes, p.policyPath), true, undefined, undefined, undefined, '', this.plannerSession(task));
    if (task.reviseNotes) await this.signal(task.id, 'plan', [task.reviseNotes]);
    await this.d.workspace.reset(repo);
    let plan: ReturnType<typeof parsePlan>;
    try {
      plan = parsePlan(output);
    } catch (e) {
      await this.forgetSession(p, task, 'plan');
      throw new StepError(`the plan agent's answer had ${(e as Error).message}`);
    }
    const t = await this.savePlan(task, plan, parsePlanTests(output), {}, parsePlanLimits(output));
    await this.moved(p, t, { plan: true });
    if (t) await this.maybeStartWithoutApproval(p, t);
  }

  /** Gives the planner installed dependencies to read. A failure is noted and planning goes on without them. */
  private async installForPlan(p: ProjectConfig, task: Task): Promise<void> {
    const { policy } = await this.d.loadPolicy(p);
    if (!policy.pipeline.installCommand) return;
    try {
      const r = await this.command(p, task, 'install', policy.pipeline.installCommand, policy.pipeline);
      if (!r.ok) this.d.log(`[${p.id}] task ${task.num}: planning without installed dependencies, the install command failed: ${r.output.slice(-300)}`);
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.num}: planning without installed dependencies (${(e as Error).message})`);
    }
    // Ignored folders such as node_modules stay; whatever else the install wrote does not.
    await this.d.workspace.reset(this.dirs(p, task).repo);
  }

  private async plannerCopyCurrent(p: ProjectConfig, task: Task, repo: string, branch: string): Promise<boolean> {
    const saved = await this.sessionRecord(task.id, 'plan');
    if (!saved || !fs.existsSync(repo)) return false;
    try {
      const token = (await this.tokenOrNull(p, 'read')) ?? undefined;
      const head = await this.d.workspace.head(repo);
      return head === saved.base && (await this.d.workspace.fetchBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch, token })) === head;
    } catch {
      return false; // a fresh clone says what is wrong, if anything is
    }
  }

  private plannerSession(task: Task) {
    return { stage: 'plan' as const, ...(task.reviseNotes ? { followUp: planFollowUp(task.reviseNotes) } : {}) };
  }

  /** Stores a task's plan and what the later steps check it by, and puts it up for approval. */
  private async savePlan(
    task: Task,
    plan: { markdown: string; files: string[]; steps: string[]; pages: string[] },
    tests: ReturnType<typeof parsePlanTests>,
    payload: Record<string, unknown> = {},
    limits: ReturnType<typeof parsePlanLimits> = { manual: [], deletes: [] },
  ): Promise<Task | null> {
    // A team dashboard cannot tell who approves a step, so there every step stays a person's.
    if (this.d.cfg.deployment === 'team') limits = { manual: limits.manual, deletes: limits.deletes };
    plan = { ...plan, markdown: `${plan.markdown}${planLimits(limits)}` };
    await this.d.store.setCursor(limitsKey(task.id), JSON.stringify(limits));
    await this.saveSteps(task.id, newSteps(limits));
    await this.d.store.setCursor(stepRunKey(task.id), '');
    await this.d.store.setExtras(task.id, { planSteps: plan.steps, planPages: plan.pages, deviations: [] });
    // A new plan starts its tests over.
    await this.d.store.setCursor(`plan_tests:${task.id}`, JSON.stringify(tests));
    await this.setTestState(task.id, emptyTestState());
    const t = await this.d.store.transition(
      task.id,
      ['planning'],
      'plan_review',
      { plan: plan.markdown, planHash: hashText(plan.markdown), planFiles: plan.files, planBodyHash: task.bodyHash, attempts: 0, fixRounds: 0, findings: [] },
      { type: 'task.planned', payload: { files: plan.files.length, plan_hash: hashText(plan.markdown), ...payload } },
    );
    if (t) await this.keepEarlierPlan(task, t);
    return t;
  }

  /**
   * The task is the plan (workflow plan: task): a quick read lists the files, steps and tests the later
   * checks need. It starts building on its own unless an approver rule covers those files, the task and
   * the code disagree, or someone else wrote the task.
   */
  private async readTask(p: ProjectConfig, task: Task, repo: string): Promise<void> {
    const output = await this.agent(p, task, 'plan', readTaskPrompt(task, task.reviseNotes, p.policyPath), true, undefined, undefined, undefined, '', this.plannerSession(task));
    if (task.reviseNotes) await this.signal(task.id, 'plan', [task.reviseNotes]);
    await this.d.workspace.reset(repo);
    let read: ReturnType<typeof parseTaskRead>;
    try {
      read = parseTaskRead(output);
    } catch (e) {
      await this.forgetSession(p, task, 'plan');
      throw new StepError(`the plan agent's answer had ${(e as Error).message}`);
    }
    const tests = parsePlanTests(output);
    const { policy } = await this.d.loadPolicy(p);
    const person = await this.d.store.getCursor(needsPersonKey(task.id));
    const approvers = requiredApprovers(policy, read.files);
    const wait = person ?? (read.conflicts.length ? 'the task and the code disagree' : approvers ? 'the task touches files with named approvers' : null);
    const t = await this.savePlan(task, { markdown: taskPlan(read, tests, task.reviseNotes), files: read.files, steps: read.steps, pages: read.pages }, tests, { mode: 'task' }, parsePlanLimits(output));
    if (!t) return;
    if (wait) {
      this.d.log(`[${p.id}] task ${task.num}: waits for approval (${wait})`);
      await this.moved(p, t, { plan: true });
      return;
    }
    await this.startWithoutApproval(p, t, 'the task is the plan');
  }

  /**
   * No plan (workflow plan: off): straight to the build, with no agent run before it. A task someone
   * else wrote still waits for a person, who reads the task itself.
   */
  private async skipPlan(p: ProjectConfig, task: Task): Promise<void> {
    const person = await this.d.store.getCursor(needsPersonKey(task.id));
    if (person) {
      const plan = [
        `No plan was written: this workflow has planning off. It waits for you because ${person}. Read the task before you approve it.`,
        ...(task.reviseNotes ? [`### Your notes since\n\n${task.reviseNotes}`] : []),
      ].join('\n\n');
      await this.moved(p, await this.savePlan(task, { markdown: plan, files: [], steps: [], pages: [] }, { cases: [], changes: [] }, { mode: 'off' }), { plan: true });
      return;
    }
    await this.d.store.setExtras(task.id, { planSteps: [], planPages: [], deviations: [] });
    await this.d.store.setCursor(`plan_tests:${task.id}`, JSON.stringify({ cases: [], changes: [] }));
    await this.setTestState(task.id, emptyTestState());
    const t = await this.d.store.transition(
      task.id,
      ['planning'],
      'approved',
      { plan: null, planHash: null, planFiles: [], planBodyHash: task.bodyHash, approvedBy: null, approvedVia: null, attempts: 0, fixRounds: 0, findings: [] },
      { type: 'task.plan_skipped' },
    );
    if (t) await this.keepEarlierPlan(task, t);
    await this.moved(p, t);
  }

  /** The plan this one replaced stays readable: its text, its files, when it was written and why it went. */
  private async keepEarlierPlan(before: Task, now: Task): Promise<void> {
    if (!before.plan || before.planHash === now.planHash) return;
    try {
      const { why, writtenAt } = replacedWhy(await this.d.store.ledger.taskEvents(now.project, now.id));
      const note = why === 'asked' ? lastNote(before.reviseNotes) : undefined;
      const list = parseEarlierPlans(await this.d.store.getCursor(earlierPlansKey(now.id)));
      const entry = { markdown: before.plan, files: before.planFiles, planHash: before.planHash, writtenAt, replacedAt: now.updatedAt, why, ...(note ? { note } : {}) };
      await this.d.store.setCursor(earlierPlansKey(now.id), JSON.stringify(addEarlierPlan(list, entry)));
    } catch (e) {
      // A record for reading only: the new plan stands whether or not the old one could be kept.
      this.d.log(`[${now.project}] task ${now.num}: could not keep the earlier plan (${(e as Error).message})`);
    }
  }

  /** Under a workflow with plan approval "skip-low-risk", a low-risk plan goes straight to building. */
  private async maybeStartWithoutApproval(p: ProjectConfig, task: Task): Promise<void> {
    const wf = await this.d.store.workflow(task.id);
    if (wf.settings.planApproval !== 'skip-low-risk') return;
    const person = await this.d.store.getCursor(needsPersonKey(task.id));
    if (person) {
      this.d.log(`[${p.id}] task ${task.num}: the plan waits for approval (${person})`);
      return;
    }
    if (hasOpenQuestions(task.plan ?? '')) {
      this.d.log(`[${p.id}] task ${task.num}: the plan waits for approval (it has open questions for you)`);
      return;
    }
    const { policy } = await this.d.loadPolicy(p);
    const risk = planIsLowRisk(policy, task.planFiles);
    if (!risk.ok) {
      this.d.log(`[${p.id}] task ${task.num}: the plan waits for approval (${risk.why})`);
      return;
    }
    await this.startWithoutApproval(p, task, risk.why);
  }

  private async startWithoutApproval(p: ProjectConfig, task: Task, why: string): Promise<void> {
    const wf = await this.d.store.workflow(task.id);
    const t = await this.d.store.transition(task.id, ['plan_review'], 'approved', { approvedBy: 'the factory', approvedVia: 'workflow', attempts: 0 }, {
      type: 'task.approved',
      payload: { by: 'the factory', via: 'workflow', plan_hash: task.planHash, why, workflow: wf.preset, workflow_hash: wf.hash },
    });
    await this.moved(p, t);
  }

  /**
   * A plan can wait for approval while other work merges: build on the default branch as it is now,
   * unless the working copy already holds changes. Never stops the build.
   */
  private async catchUp(p: ProjectConfig, task: Task, repo: string): Promise<void> {
    try {
      if ((await this.d.workspace.diff(repo)).files.length) return;
      const { defaultBranch } = await this.d.loadPolicy(p);
      const sha = await this.d.workspace.fetchBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: defaultBranch, token: (await this.tokenOrNull(p, 'read')) ?? undefined });
      if (!sha || sha === (await this.d.workspace.head(repo))) return;
      await this.d.workspace.resetTo(repo, sha);
      await this.d.store.setCursor(`proof_base:${task.id}`, sha);
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.num}: building from the copy the plan was written on (${(e as Error).message})`);
    }
  }

  private async build(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    const { policy } = await this.d.loadPolicy(p);
    const { repo } = this.dirs(p, task);
    if (!fs.existsSync(repo)) throw new StuckError('the working copy is gone; press Retry to plan again');
    if (await this.d.store.getCursor(freshBuildKey(task.id))) {
      await this.d.workspace.resetTo(repo, await this.d.workspace.head(repo));
      await this.d.store.setCursor(freshBuildKey(task.id), '');
    }
    await this.catchUp(p, task, repo);
    if (policy.pipeline.installCommand) {
      const r = await this.command(p, task, 'install', policy.pipeline.installCommand, policy.pipeline);
      if (!r.ok) throw new StepError(`install command failed: ${r.output.slice(-300)}`);
    }
    const { settings } = await this.d.store.workflow(task.id);
    if (locksTests(settings.testFirst) && !(await this.writeTests(p, task, policy))) return;
    const state = await this.testState(task.id);
    const extras = await this.d.store.extras(task.id);
    const visual = Boolean(policy.proof.screenshots) && settings.screenshots;
    const built = await this.agent(p, task, 'build', buildPrompt(task, extras.planSteps, visual, await this.testRules(task.id), await this.asks(task, 'writer')), false, undefined, undefined, undefined, '', { stage: 'build' });
    // Without a usable list from the builder, the check opens the plan's pages as they load.
    const listed = visual ? parseViews(built) : null;
    if (visual) await this.setViews(task.id, listed?.length ? listed : extras.planPages.map((x) => ({ path: x, steps: [] })));
    await this.d.store.setExtras(task.id, { deviations: parseDeviations(built) });
    if (await this.disputed(p, task, built, 'building')) return;
    const diff = await this.d.workspace.diff(repo);
    if (!diff.files.some((f) => !(f in state.files))) throw new StuckError('the build agent made no changes');
    await this.moved(p, await this.d.store.transition(task.id, ['building'], 'reviewing', { attempts: 0 }, { type: 'task.built', payload: { files: diff.files.length } }));
  }

  // --- test-first ---------------------------------------------------------------

  private async testState(taskId: number): Promise<TestState> {
    const saved = await this.d.store.getCursor(`test_lock:${taskId}`);
    return saved ? { ...emptyTestState(), ...JSON.parse(saved) } : emptyTestState();
  }

  private setTestState(taskId: number, state: TestState): Promise<void> {
    return this.d.store.setCursor(`test_lock:${taskId}`, JSON.stringify(state));
  }

  private async planLimitsOf(taskId: number): Promise<PlanLimits> {
    const saved = await this.d.store.getCursor(limitsKey(taskId));
    return saved ? JSON.parse(saved) : { manual: [], deletes: [] };
  }

  private async planTests(taskId: number): Promise<ReturnType<typeof parsePlanTests>> {
    const saved = await this.d.store.getCursor(`plan_tests:${taskId}`);
    return saved ? JSON.parse(saved) : { cases: [], changes: [] };
  }

  /** Puts back locked tests an agent or a test run changed, and remembers that it did. */
  private async holdLock(p: ProjectConfig, task: Task): Promise<void> {
    const state = await this.testState(task.id);
    if (!Object.keys(state.files).length) return;
    const { repo, vault } = this.dirs(p, task);
    if (!fs.existsSync(repo)) return;
    const back = lock.restore(repo, vault, state.files);
    if (!back.length) return;
    this.d.log(`[${p.id}] task ${task.num}: put locked tests back: ${back.join(', ')}`);
    await this.setTestState(task.id, { ...state, restored: [...new Set([...state.restored, ...back])] });
    await this.d.store.ledger.recordEvent(p.id, 'task.tests_restored', { task: task.id, files: back });
  }

  /** Takes the working copy's version of the locked tests as the new one (your commits, or a merge of main). */
  private async relock(p: ProjectConfig, task: Task): Promise<void> {
    const state = await this.testState(task.id);
    if (!Object.keys(state.files).length) return;
    const { repo, vault } = this.dirs(p, task);
    await this.setTestState(task.id, { ...state, files: lock.keep(repo, vault, Object.keys(state.files)) });
  }

  private async testRules(taskId: number): Promise<TestRules | undefined> {
    const { settings } = await this.d.store.workflow(taskId);
    if (settings.testFirst === 'off') return undefined;
    if (settings.testFirst === 'same-agent') return { locked: [], writeFirst: true };
    const state = await this.testState(taskId);
    return { locked: Object.keys(state.files), ...(state.kept ? { kept: state.kept } : {}) };
  }

  /**
   * Another agent writes the tests, Masna checks they fail on the code as it is, and locks them.
   * False when the task now waits for you.
   */
  private async writeTests(p: ProjectConfig, task: Task, policy: Policy): Promise<boolean> {
    let state = await this.testState(task.id);
    if (state.phase === 'locked' || state.phase === 'skipped') return true;
    const planned = await this.planTests(task.id);
    const cmd = policy.pipeline.testCommand;
    const skip = async (note: string) => {
      await this.setTestState(task.id, { ...state, phase: 'skipped', note });
      await this.d.store.ledger.recordEvent(p.id, 'task.tests_skipped', { task: task.id, reason: note });
      return true;
    };
    if (!cmd) return skip('the policy has no test_command, so new tests could not be checked');
    if (!planned.cases.length && planned.noTests) return skip(planned.noTests);
    const { repo, vault, hidden } = this.dirs(p, task);
    const { settings } = await this.d.store.workflow(task.id);
    const wantHidden = settings.testFirst === 'hidden';
    // The writer's own files as it last left them, put back when it continues its session on a rewrite.
    const own = path.join(this.dirs(p, task).base, 'sessions', 'tests-files');
    if (!state.rewrite) fs.rmSync(own, { recursive: true, force: true });
    fs.mkdirSync(own, { recursive: true });
    let mine: Record<string, string> = state.rewrite ? JSON.parse((await this.d.store.getCursor(`tests_files:${task.id}`)) || '{}') : {};
    const prepare = async (resumed: boolean) => {
      await this.d.workspace.resetTo(repo, await this.d.workspace.head(repo));
      if (resumed) lock.restore(repo, own, mine);
    };
    // Back to the clean commit: an earlier try's tests are staged, and a plain reset would keep them.
    await this.d.workspace.resetTo(repo, await this.d.workspace.head(repo));
    for (const d of [vault, hidden]) fs.rmSync(d, { recursive: true, force: true });
    const before = await this.d.workspace.treeHash(repo);
    const first = await this.command(p, task, 'test', cmd, policy.pipeline, false);
    const baseline = { ok: first.ok, counts: parseTestCounts(first.output) };
    let feedback = state.rewrite;
    // What the second reviewer said of the first tests, to check the rewrite against.
    let found: string[] = [];
    let concerns: string[] = [];
    for (let attempt = 1; ; attempt++) {
      await this.d.workspace.resetTo(repo, await this.d.workspace.head(repo));
      const out = await this.agent(p, task, 'tests', testsPrompt(task, { hidden: wantHidden, command: cmd, cases: planned.cases, feedback }), false, undefined, undefined, undefined, '', { stage: 'tests', prepare, ...(feedback ? { followUp: testsFollowUp(feedback) } : {}) });
      const changed = await this.d.workspace.changedSince(repo, before);
      // Only tests and what tests use; an existing test may gain cases but lose nothing.
      const { patch } = await this.d.workspace.diff(repo);
      const weakened = lock.weakenedTests(patch, planned.changes).map((w) => w.file);
      const undo = changed.filter((f) => !lock.isTestSupportPath(f) || weakened.includes(f) || !lock.isPlainFile(repo, f));
      if (undo.length) await this.d.workspace.restorePaths(repo, before, undo);
      const files = changed.filter((f) => !undo.includes(f));
      mine = lock.keep(repo, own, files);
      await this.d.store.setCursor(`tests_files:${task.id}`, JSON.stringify(mine));
      const cases = parseTestCases(out);
      const created = new Set(lock.patchFiles(patch).filter((f) => f.created).map((f) => f.path));
      const secret = wantHidden ? files.filter((f) => created.has(f) && (/holdout/i.test(path.basename(f)) || cases.some((c) => c.hidden && c.file === f))) : [];
      const seen = files.filter((f) => !secret.includes(f));
      let problem: string | null = null;
      let red: TestState['red'] = 'unverified';
      if (!seen.length) problem = 'You wrote no test files. Add tests for the behaviours in the plan.';
      else {
        // The red check runs the tests the builder will see, without the hidden ones.
        const vaulted = lock.keep(repo, hidden, secret);
        lock.remove(repo, secret);
        const run = await this.command(p, task, 'test', cmd, policy.pipeline, false);
        lock.restore(repo, hidden, vaulted);
        if (baseline.ok) red = run.ok ? 'passed' : 'failed';
        if (red === 'passed') problem = 'Every test passes on the code as it is, so these tests prove nothing about the change. Test behaviour that does not exist yet (or, for a bug, that is wrong now).';
        else if (wantHidden && !secret.length) problem = 'You wrote no hidden tests. Add new files with "holdout" in the name.';
      }
      // The second reviewer reads the first tests once they pass Masna's own checks, and always reads a
      // rewrite. There is one rewrite: what is still open after it is shown to you, not sent round again.
      if (settings.review === 'debate' && seen.length && (attempt === 2 || !problem)) {
        const open = await this.checkTests(p, task, found);
        if (attempt === 2) concerns = open;
        else if (open.length) {
          found = open;
          problem = `Another reviewer found these problems:\n${open.map((f) => `- ${f}`).join('\n')}`;
        }
      }
      if (problem && attempt < 2) {
        feedback = problem;
        await this.d.store.ledger.recordEvent(p.id, 'task.tests_rewrite', { task: task.id, by: found.length ? 'review' : 'check', problems: found.length ? found : [problem] });
        continue;
      }
      if (!seen.length) throw new StepError('the test writer wrote no tests');
      const known = cases.map((c) => ({ ...c, hidden: Boolean(c.file && secret.includes(c.file)) }));
      // The hidden files leave the working copy before any agent can read them.
      const kept = { files: lock.keep(repo, vault, seen), hidden: lock.keep(repo, hidden, secret) };
      lock.remove(repo, secret);
      const waits = red === 'passed' ? 'not_red' : settings.testApproval ? 'approval' : null;
      state = {
        ...state, ...kept, cases: known, baseline, red, rewrite: undefined,
        phase: waits ? 'written' : 'locked',
        concerns: concerns.length ? concerns : undefined,
        waiting: waits ? { why: waits, resume: 'building' } : undefined,
      };
      await this.setTestState(task.id, state);
      await this.d.store.ledger.recordEvent(p.id, 'task.tests_written', { task: task.id, files: seen.length, hidden: secret.length, red, ...(attempt > 1 ? { rewritten: true, open: concerns } : {}) });
      if (!waits) return true;
      await this.moved(p, await this.d.store.transition(task.id, ['building'], 'test_review', { attempts: 0 }, { type: 'task.tests_waiting', payload: { why: waits } }));
      return false;
    }
  }

  /** The second reviewer reads the tests before they are locked (debate workflows). Its trouble stops nothing. */
  private async checkTests(p: ProjectConfig, task: Task, earlier: string[] = []): Promise<string[]> {
    const { repo } = this.dirs(p, task);
    const tree = await this.d.workspace.treeHash(repo);
    const diff = await this.d.workspace.diff(repo);
    try {
      return parseTestCheck(await this.withoutAgentConfig(p, task, () => this.agent(p, task, 'challenge', testCheckPrompt(task, diff.patch, earlier), true, undefined, undefined, undefined, 'Test check: ')));
    } catch (e) {
      if (e instanceof HeldError) throw e;
      this.d.log(`[${p.id}] task ${task.num}: the check of the tests failed: ${(e as Error).message}`);
      return [];
    } finally {
      const changed = await this.d.workspace.changedSince(repo, tree);
      if (changed.length) await this.d.workspace.restorePaths(repo, tree, changed);
    }
  }

  /** A writing agent said a locked test is wrong: the task waits for you. */
  private async disputed(p: ProjectConfig, task: Task, output: string, resume: 'building' | 'fixing'): Promise<boolean> {
    const state = await this.testState(task.id);
    const disputes = parseDisputes(output);
    if (state.phase !== 'locked' || !Object.keys(state.files).length || !disputes.length) return false;
    await this.setTestState(task.id, { ...state, waiting: { why: 'dispute', resume, disputes } });
    await this.moved(p, await this.d.store.transition(task.id, [resume], 'test_review', { attempts: 0 }, { type: 'task.tests_disputed', payload: { disputes } }));
    return true;
  }

  /** You asked for other tests on a task that already has a PR: the writer changes them, then they lock again. */
  private async rewriteTests(p: ProjectConfig, task: Task): Promise<void> {
    const state = await this.testState(task.id);
    if (!state.rewrite) return;
    const { policy } = await this.d.loadPolicy(p);
    const cmd = policy.pipeline.testCommand;
    if (!cmd) return;
    const { repo, vault } = this.dirs(p, task);
    const before = await this.d.workspace.treeHash(repo);
    // Unlocked while the writer works.
    await this.setTestState(task.id, { ...state, files: {} });
    let done = false;
    try {
      await this.agent(p, task, 'tests', testsPrompt(task, { hidden: false, command: cmd, cases: (await this.planTests(task.id)).cases, feedback: state.rewrite }), false, undefined, undefined, undefined, '', { stage: 'tests', followUp: testsFollowUp(state.rewrite) });
      const changed = await this.d.workspace.changedSince(repo, before);
      const undo = changed.filter((f) => !lock.isTestSupportPath(f) || (fs.existsSync(path.join(repo, f)) && !lock.isPlainFile(repo, f)));
      if (undo.length) await this.d.workspace.restorePaths(repo, before, undo);
      const files = [...new Set([...Object.keys(state.files), ...changed.filter((f) => !undo.includes(f))])];
      await this.setTestState(task.id, { ...state, files: lock.keep(repo, vault, files), rewrite: undefined, waiting: undefined });
      done = true;
    } finally {
      if (!done) await this.setTestState(task.id, state);
    }
  }

  /** The test-first side of a task for the dashboard and the CLI, or null when it has none. */
  async testView(taskId: number): Promise<TaskTests | null> {
    const task = await this.d.store.get(taskId);
    const state = await this.testState(taskId);
    if (!task || state.phase === 'none') return null;
    const p = this.d.cfg.projects.find((x) => x.id === task.project);
    const dirs = p ? this.dirs(p, task) : null;
    const read = (dir: string, f: string) => {
      try {
        return fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 20_000);
      } catch {
        return '';
      }
    };
    // Read from the kept copies, never the working copy an agent can write to.
    const files = dirs
      ? [
          ...Object.keys(state.files).map((f) => ({ path: f, hidden: false, content: read(dirs.vault, f) })),
          ...Object.keys(state.hidden).map((f) => ({ path: f, hidden: true, content: read(dirs.hidden, f) })),
        ]
      : [];
    return {
      phase: state.phase, cases: state.cases, files, restored: state.restored,
      ...(state.concerns?.length ? { concerns: state.concerns } : {}),
      ...(state.red ? { red: state.red } : {}), ...(state.note ? { note: state.note } : {}),
      ...(task.state === 'test_review' && state.waiting ? { waiting: { why: state.waiting.why, ...(state.waiting.disputes ? { disputes: state.waiting.disputes } : {}) } } : {}),
    };
  }

  /** You accept the tests as they are: the first approval, or keeping them after a dispute. */
  async approveTests(taskId: number, actor: Actor, note = ''): Promise<ApprovalResult> {
    return this.answerTests(taskId, actor, async (task, state) => {
      const why = state.waiting!.why;
      await this.setTestState(task.id, { ...state, phase: 'locked', waiting: undefined, ...(why === 'dispute' ? { kept: note.trim() || 'the tests are right.' } : {}) });
      return { to: state.waiting!.resume, type: why === 'dispute' ? 'task.tests_kept' : 'task.tests_approved' };
    });
  }

  /** You ask the test writer to change the tests. Before a PR exists the build starts over on the new ones. */
  async reviseTests(taskId: number, notes: string, actor: Actor): Promise<ApprovalResult> {
    return this.answerTests(taskId, actor, async (task, state) => {
      const why = notes.trim() || state.waiting!.disputes?.map((d) => `${d.test}: ${d.reason}`).join('\n') || 'Write better tests.';
      if (task.branch) {
        await this.setTestState(task.id, { ...state, rewrite: why, waiting: undefined });
        return { to: 'fixing' as const, type: 'task.tests_revise' };
      }
      await this.setTestState(task.id, { ...state, phase: 'none', files: {}, hidden: {}, rewrite: why, waiting: undefined });
      return { to: 'building' as const, type: 'task.tests_revise' };
    });
  }

  private async answerTests(taskId: number, actor: Actor, act: (task: Task, state: TestState) => Promise<{ to: 'building' | 'fixing'; type: string }>): Promise<ApprovalResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return { ok: false, need: [], reason: 'no such task' };
    const state = await this.testState(taskId);
    if (task.state !== 'test_review' || !state.waiting) return { ok: false, need: [], reason: `the task is ${task.state.replace('_', ' ')}, not waiting on its tests` };
    const p = this.project(task);
    const policy = await this.policyFor(p);
    if ('error' in policy) return { ok: false, need: [], reason: policy.error };
    const check = checkApproval(policy, task.planFiles, actor);
    if (!check.ok) return { ok: false, need: check.need, reason: check.need.length ? `this needs approval from ${check.need.join(' or ')}` : 'the approver could not be identified' };
    const { to, type } = await act(task, state);
    const t = await this.d.store.transition(taskId, ['test_review'], to, { attempts: 0 }, { type, payload: { by: check.who } });
    if (!t) return { ok: false, need: [], reason: 'the task changed; reload and try again' };
    await this.moved(p, t);
    return { ok: true, task: t };
  }

  private async review(p: ProjectConfig, task: Task): Promise<void> {
    if (task.source === 'pr') return this.reviewPr(p, task);
    await this.requireDocker();
    const { policy } = await this.d.loadPolicy(p);
    const { repo } = this.dirs(p, task);
    await this.adopt(p, task, repo);
    const cmd = policy.pipeline.testCommand ?? null;
    await this.holdLock(p, task);
    if (await this.d.store.getCursor(settledKey(task.id))) {
      if (await this.openSettled(p, task, repo)) return;
      await this.d.store.setCursor(settledKey(task.id), '');
    }
    const treeBefore = await this.proofStep(p, task, 'tree hash', () => this.d.workspace.treeHash(repo), null);
    const started = Date.now();
    let tests = cmd ? await this.command(p, task, 'test', cmd, policy.pipeline) : { ok: true, output: 'No test_command in the policy.', code: 0 };
    if (!cmd) await this.skippedTests(task, 'no test command');
    let seconds = (Date.now() - started) / 1000;
    let testedTree = await this.proofStep(p, task, 'tree hash', () => this.d.workspace.treeHash(repo), null);
    // A step like "run lint" changes no line: the policy's check command for it, run here, is its proof.
    const checks: Ran[] = [];
    const asked = tests.ok ? (await this.d.store.extras(task.id)).planSteps : [];
    for (const command of policy.pipeline.checkCommands ?? []) {
      if (!asked.some((s) => commandsFor(s, undefined, [{ command, ok: true }]))) continue;
      checks.push({ command, ok: (await this.command(p, task, 'test', command, policy.pipeline, false)).ok });
    }
    const changedByTests = treeBefore ? await this.proofStep(p, task, 'test changes', () => this.d.workspace.changedSince(repo, treeBefore), []) : [];
    // Hidden tests join only for their own run, and leave before anything reads the working copy.
    const testState = await this.testState(task.id);
    const secret = Object.keys(testState.hidden);
    let hiddenFailed = false;
    let counted = tests.output;
    if (cmd && secret.length && tests.ok) {
      lock.restore(repo, this.dirs(p, task).hidden, testState.hidden);
      try {
        const all = await this.command(p, task, 'test', cmd, policy.pipeline);
        seconds = (Date.now() - started) / 1000;
        testedTree = await this.proofStep(p, task, 'tree hash', () => this.d.workspace.treeHash(repo), null);
        hiddenFailed = !all.ok;
        counted = all.output;
      } finally {
        lock.remove(repo, secret);
      }
    }
    const diff = await this.d.workspace.diff(repo);
    const baseSha = await this.d.store.getCursor(`proof_base:${task.id}`);
    const whole = baseSha ? await this.proofStep(p, task, 'whole diff', () => this.d.workspace.diff(repo, baseSha), diff) : diff;
    // Until there is a pull request, the dashboard shows the change from this copy of it.
    if (!task.prNumber) {
      await this.proofStep(p, task, 'diff snapshot', async () => {
        const full = await this.d.workspace.diff(repo, baseSha || 'HEAD', 100_000);
        await this.d.store.setCursor(diffSnapshotKey(task.id), JSON.stringify(snapshotOf(whole.patch, full.patch, new Date().toISOString())));
      }, undefined);
    }
    const extras = await this.d.store.extras(task.id);
    const wf = await this.d.store.workflow(task.id);
    const local = wf.settings.localCi ? await this.runLocalCi(p, task, repo, baseSha) : null;
    // A change that fails its own CI is not ready: it goes straight back to be fixed, and the
    // reviewer (and the challenger) read it once CI passes, so no agent reviews code about to change.
    const ciFailed = Boolean(local?.jobs.some((j) => j.ok === false));
    const size = changedLines(whole.patch);
    const tooBig = wf.settings.maxReviewLines !== null && size > wf.settings.maxReviewLines;
    // A change going straight back for its CI is not opened either; the last round is, for the draft PR.
    const visual = wf.settings.screenshots && (!ciFailed || task.fixRounds >= task.fixGrant) ? await this.visualCheck(p, task, policy, whole.files) : null;
    const round = await this.roundsSoFar(p, task, repo);
    let review: Review;
    if (ciFailed) {
      review = { summary: 'Not reviewed yet: local CI failed, so the change goes back to be fixed first. The review runs once CI passes.', findings: [], checklist: null };
    } else if (tooBig) {
      review = { summary: `Not reviewed: ${size} changed lines is over this workflow's limit of ${wf.settings.maxReviewLines}. A person needs to review it.`, findings: [], checklist: null };
    } else if (wf.settings.review === 'off') {
      review = { summary: 'No agent review: review is off in this workflow. Tests and the gate still run.', findings: [], checklist: null };
    } else {
      const screens = this.screensFor(p, task, visual);
      // A test can only show something where the tests pass without it.
      const probing = Boolean(cmd) && tests.ok;
      const budget = { left: probing ? wf.settings.reviewTests ?? 3 : 0, ran: 0, confirmed: 0, dropped: 0 };
      const asks = await this.asks(task, 'reviewer');
      const output = await this.withoutAgentConfig(p, task, () => this.agent(p, task, 'review', reviewPrompt(task, whole.patch, tests, extras.planSteps, extras.deviations, screens?.prompt, asks, round.past, budget.left), true, undefined, undefined, screens?.images, '', { stage: 'review', fresh: true }));
      await this.d.workspace.reset(repo); // the reviewer may not edit; staged build changes survive
      try {
        review = parseReview(output);
      } catch (e) {
        if (e instanceof HeldError) throw e;
        throw new StepError(`the review agent's answer had ${(e as Error).message}`);
      }
      // The whole change, not only the last round's: each round is committed, and an unfixed problem may be older.
      const patch = whole.patch;
      review = { ...review, findings: await this.probe(p, task, policy, patch, review.findings, budget, '') };
      review = await this.specialists(p, task, policy, whole, patch, tests, review, round.ran, budget);
      if (budget.ran) {
        review = { ...review, summary: `${review.summary}\n\nMasna ran ${budget.ran} of the reviewers' tests: ${budget.confirmed} finding(s) confirmed, ${budget.dropped} dropped.` };
        await this.d.store.ledger.recordEvent(p.id, 'task.probed', { task: task.id, ran: budget.ran, confirmed: budget.confirmed, dropped: budget.dropped });
      }
      if (wf.settings.review === 'debate') review = await this.challenge(p, task, wf.settings.challenger, review, patch, tests);
    }
    const reviewed = !ciFailed && !tooBig && wf.settings.review !== 'off';
    // What the reviewer did not call fixed is still a finding.
    review = await this.withEarlier(task.id, round, review, reviewed);
    const findings = [...review.findings];
    if (!tests.ok) findings.unshift({ severity: 'blocking', priority: 5, message: `Tests failed:\n${tests.output.slice(-1500)}` });
    findings.unshift(...(await this.testFindings(p, task, whole.patch, { hiddenFailed, counts: cmd && tests.ok && !hiddenFailed ? parseTestCounts(counted) : null })));
    for (const j of local?.jobs ?? []) {
      if (j.ok !== false) continue;
      findings.unshift({
        severity: 'blocking', priority: 5,
        message: `Local CI: the repository's CI job \`${j.name}\` (${j.workflow}) failed${j.step ? ` at step "${j.step}"` : ''}${j.error ? `: ${j.error}` : ''}. Make it pass the way GitHub would run it.`,
        ...(j.log ? { evidence: j.log } : {}),
      });
    }
    if (visual && 'problems' in visual) findings.unshift(...visualFindings(visual.problems));
    if (local) review = { ...review, summary: `${review.summary}\n\n${localCiSummary(local)}` };
    const hasSteps = extras.planSteps.length > 0 && !tooBig && !ciFailed;
    const checklist = hasSteps
      ? await this.proofStep(p, task, 'checklist', async () =>
          verifyChecklist(extras.planSteps, review.checklist, extras.deviations, { patch: whole.patch, testNameExists: testNameIndex(repo, isTestFile), ran: { command: cmd, ok: tests.ok }, checks }), null)
      : null;
    if (checklist) findings.push(...checklistFindings(checklist));
    const receipt: Receipt | null = testedTree
      ? {
          command: cmd, ok: tests.ok && !hiddenFailed, exitCode: hiddenFailed ? 1 : tests.code, seconds, counts: cmd && !hiddenFailed ? parseTestCounts(counted) : null, skipped: cmd && tests.ok && !hiddenFailed ? nothingRan(counted) : null,
          changedTests: changedTests(whole.patch), tail: tests.output.split('\n').slice(-40).join('\n'), testedTree, changedByTests,
        }
      : null;
    const parts: ProofParts = { receipt, checklist, hasSteps, deviations: extras.deviations, shots: visual, localCi: local };
    findings.push(...(await this.drift(p, task, policy, whole.files)));
    if (tooBig) findings.push({ severity: 'minor', priority: 3, message: review.summary });
    const classified = classifyFindings(findings, wf.settings.blockAt);
    findings.splice(0, findings.length, ...classified);
    // What the person said is not a problem stays on the task, but neither blocks nor reaches the PR.
    const standing = await this.standing(task.id, findings);
    const blocking = standing.filter((f) => f.severity === 'blocking');
    const s = this.d.store;
    const reviewedTree = await this.proofStep(p, task, 'tree hash', () => this.d.workspace.treeHash(repo), null);
    const saved: SavedReview = { tree: reviewedTree, review: { summary: review.summary, purpose: review.purpose, changes: review.changes }, findings, parts };
    await s.setCursor(lastReviewKey(task.id), JSON.stringify(saved));
    await this.logRound(task.id, round, review, findings, { reviewed, partial: ciFailed || tooBig });
    // A person may have cancelled while the reviewer ran: never push or open a PR for a task that moved on.
    const stillReviewing = async () => (await s.get(task.id))?.state === 'reviewing';
    if (tooBig && !blocking.length) {
      // Nothing the factory checked blocks it, but no agent read it: a draft PR waits for a person.
      if (!(await stillReviewing())) return;
      const pr = await this.openPr(p, task, true, review, standing, parts);
      const t = await s.transition(task.id, ['reviewing'], 'pr_open', { ...pr, findings, attempts: 0 }, { type: 'task.pr_opened', payload: { pr: pr.prNumber, too_big: size } });
      if (!t) await this.orphanedPr(task, pr);
      await this.moved(p, t);
      return;
    }
    if (!blocking.length) {
      if (!(await stillReviewing())) return;
      const pr = await this.openPr(p, task, false, review, standing, parts);
      await s.setCursor(acceptedKey(p.id, pr.prNumber!), '');
      const t = await s.transition(task.id, ['reviewing'], 'pr_open', { ...pr, findings, attempts: 0 }, { type: 'task.pr_opened', payload: { pr: pr.prNumber } });
      if (!t) await this.orphanedPr(task, pr);
      await this.moved(p, t);
      return;
    }
    if (task.fixRounds < task.fixGrant) {
      await this.signal(task.id, 'review', blocking.filter((f) => !f.author).map((f) => `${f.file ? `${f.file}: ` : ''}${f.message}`));
      if (!(await stillReviewing())) return;
      await this.pushRound(p, task);
      await this.moved(p, await s.transition(task.id, ['reviewing'], 'fixing', { findings, attempts: 0 }, { type: 'task.review_blocked', payload: { blocking: blocking.length } }));
      return;
    }
    if (!(await stillReviewing())) return;
    const pr = await this.openPr(p, task, true, review, standing, parts);
    const more = retryRounds(wf.settings.fixRounds);
    const reason = `review found blocking problems after ${task.fixRounds} fix round${task.fixRounds === 1 ? '' : 's'}; a draft PR is open. Fix it by hand, or press Retry for ${more} more round${more === 1 ? '' : 's'}.`;
    await this.moved(
      p,
      await s.transition(task.id, ['reviewing'], 'stuck', { ...pr, findings, stuckReason: reason, resumeState: 'fixing', attempts: 0 }, {
        type: 'task.stuck',
        payload: { reason: 'fix limit', pr: pr.prNumber },
      }),
    );
  }

  private async findingLog(taskId: number): Promise<FindingLog> {
    const saved = await this.d.store.getCursor(findingLogKey(taskId));
    return saved ? (JSON.parse(saved) as FindingLog) : emptyLog();
  }

  /** What the reviewer about to run is told of earlier rounds, and which specialists already had their turn. */
  private async roundsSoFar(p: ProjectConfig, task: Task, repo: string): Promise<Round> {
    const tree = await this.proofStep(p, task, 'tree hash', () => this.d.workspace.treeHash(repo), null);
    const log = await this.findingLog(task.id);
    const before = roundsBefore(log, tree);
    const ran = new Set(before.rounds.flatMap((r) => r.lenses ?? []));
    const aside = new Set((await this.dismissed(task.id)).map((d) => d.key));
    const open = before.items.filter((i) => i.by === 'review' && i.status === 'open' && !aside.has(findingKey(i.finding)));
    const last = before.rounds.findLast((r) => r.reviewed);
    if (!last) return { tree, log, ran, open };
    const fix = last.tree && last.tree !== tree ? await this.proofStep(p, task, 'fix diff', async () => (await this.d.workspace.diff(repo, last.tree!)).patch, undefined) : undefined;
    return { tree, log, ran, open, past: { findings: open.map(({ id, finding }) => ({ id, finding })), ...(fix ? { fix } : {}) } };
  }

  /** The review plus the earlier findings the reviewer has not called fixed. */
  private async withEarlier(taskId: number, round: Round, review: Review, reviewed: boolean): Promise<Review> {
    const earlier = (reviewed && review.earlier) || new Map<number, 'fixed' | 'open'>();
    const listed = new Set(review.findings.map(findingKey));
    const open = new Set(round.open.map((i) => i.id));
    const still = carriedOver({ rounds: [], items: round.open }, earlier).filter((f) => !listed.has(findingKey(f)));
    if (!still.length && !open.size) return review;
    return { ...review, earlier, findings: [...review.findings, ...still] };
  }

  /** Adds this round to the task's history of findings. `findings` are the round's, checks included. */
  private async logRound(taskId: number, round: Round, review: Review, findings: Finding[], how: { reviewed: boolean; partial: boolean }): Promise<void> {
    const fromReview = new Set(review.findings.map(findingKey));
    const next = recordRound(round.log, {
      at: new Date().toISOString(),
      tree: round.tree,
      ...how,
      lenses: review.lenses,
      review: findings.filter((f) => fromReview.has(findingKey(f))),
      checks: findings.filter((f) => !fromReview.has(findingKey(f))),
      earlier: review.earlier ?? new Map(),
    });
    await this.d.store.setCursor(findingLogKey(taskId), JSON.stringify(next));
  }

  /** The findings the person has not said are not a problem. */
  private async standing(taskId: number, findings: Finding[]): Promise<Finding[]> {
    const aside = new Set((await this.dismissed(taskId)).map((d) => d.key));
    return findings.filter((f) => !aside.has(findingKey(f)));
  }

  /**
   * Readies the pull request from the last review, with no agent run: the person dismissed everything
   * that blocked it. False when the code changed since that review, or something still blocks.
   */
  private async openSettled(p: ProjectConfig, task: Task, repo: string): Promise<boolean> {
    const stored = await this.d.store.getCursor(lastReviewKey(task.id));
    if (!stored) return false;
    const last: SavedReview = JSON.parse(stored);
    if (!last.tree || (await this.d.workspace.treeHash(repo)) !== last.tree) return false;
    const standing = await this.standing(task.id, last.findings);
    if (standing.some((f) => f.severity === 'blocking')) return false;
    if ((await this.d.store.get(task.id))?.state !== 'reviewing') return true;
    const pr = await this.openPr(p, task, false, last.review, standing, last.parts);
    await this.d.store.setCursor(settledKey(task.id), '');
    const t = await this.d.store.transition(task.id, ['reviewing'], 'pr_open', { ...pr, findings: last.findings, attempts: 0 }, { type: 'task.pr_opened', payload: { pr: pr.prNumber, settled: true } });
    if (!t) await this.orphanedPr(task, pr);
    await this.moved(p, t);
    return true;
  }

  /** For the PR: the tests written before the code, when they were and still stand. */
  private async writtenFirst(taskId: number, receipt: Receipt | null): Promise<{ tests: number; hidden: number; red: boolean; pass: boolean; concerns: string[] } | null> {
    const state = await this.testState(taskId);
    if (state.phase !== 'locked') return null;
    return { tests: state.cases.length || Object.keys(state.files).length, hidden: state.cases.filter((c) => c.hidden).length, red: state.red === 'failed', pass: Boolean(receipt?.ok), concerns: state.concerns ?? [] };
  }

  /** What the tests themselves say about the change, apart from whether they pass. */
  private async testFindings(p: ProjectConfig, task: Task, patch: string, run: { hiddenFailed: boolean; counts: ReturnType<typeof parseTestCounts> }): Promise<Finding[]> {
    const { settings } = await this.d.store.workflow(task.id);
    const state = await this.testState(task.id);
    const locked = [...Object.keys(state.files), ...Object.keys(state.hidden)];
    const out: Finding[] = [];
    if (settings.guardTests) out.push(...lock.guardFindings(patch, [...locked, ...state.yours, ...(await this.planTests(task.id)).changes], (await this.planLimitsOf(task.id)).deletes));
    if (run.hiddenFailed) {
      // The builder learns which behaviours are checked, never the test code or its output.
      const names = state.cases.filter((c) => c.hidden).map((c) => `- ${c.name}`);
      out.push({ severity: 'blocking', priority: 5, message: `A hidden test failed: the change does not yet handle at least one of these behaviours. Make the code right for every input, not only the visible tests'.${names.length ? `\n${names.join('\n')}` : ''}` });
    }
    const short = lock.missingTests(state.baseline?.counts ?? null, run.counts, lock.addedTestCount(patch, Object.keys(state.files)));
    if (short && state.phase === 'locked') out.push({ severity: 'blocking', priority: 5, message: `The new tests did not all run: ${short}. Check the test settings.` });
    if (state.restored.length) out.push({ severity: 'minor', priority: 3, message: `An agent tried to change locked tests (${state.restored.join(', ')}); Masna put them back.` });
    if (state.phase === 'skipped') out.push({ severity: 'minor', priority: 2, message: `No tests were written before the change: ${state.note}.` });
    return out;
  }

  /**
   * Runs the probes of one reviewer's findings, each on its own copy of the working tree, and asks that
   * reviewer what they show. Anything that goes wrong leaves the findings as the reviewer gave them.
   */
  private async probe(p: ProjectConfig, task: Task, policy: Policy, patch: string, given: Finding[], budget: ProbeBudget, label: string): Promise<Finding[]> {
    const cmd = policy.pipeline.testCommand;
    const chosen = cmd ? given.filter((f) => f.probe && (f.priority ?? 0) >= 3).sort((a, b) => b.priority! - a.priority!).slice(0, budget.left) : [];
    const plain = () => given.map(({ probe, ...f }) => f);
    if (!chosen.length) return plain();
    const { base, repo } = this.dirs(p, task);
    const copy = path.join(base, 'probe');
    try {
      const runs: ProbeRun[] = [];
      for (const finding of chosen) {
        budget.left--;
        fs.rmSync(copy, { recursive: true, force: true });
        fs.cpSync(repo, copy, { recursive: true, verbatimSymlinks: true });
        const refused = applyProbe(copy, finding.probe!);
        if (refused) {
          runs.push({ finding, passed: null, output: refused });
          continue;
        }
        const { env = {}, services } = policy.pipeline;
        const r = await this.d.sandbox.run({ workdir: copy, command: ['sh', '-c', cmd!], env, timeoutMs: this.timeoutMs(p), network: true, ...(services ? { services } : {}) });
        if (r.unavailable) throw new Error(r.unavailable);
        budget.ran++;
        runs.push({ finding, passed: r.code === 0 && !r.timedOut, output: stripAnsi(`${r.stdout}\n${r.stderr}`).trim() });
      }
      // The general reviewer's session is kept, so it is told only the results; a specialist is given the change again.
      const keep: Keep | undefined = label ? undefined : { stage: 'review', followUp: probeFollowUp(runs) };
      const out = await this.withoutAgentConfig(p, task, () => this.agent(p, task, 'review', probePrompt(task, patch, runs), true, undefined, label ? 'specialists' : undefined, undefined, label, keep));
      await this.d.workspace.reset(repo);
      const r = applyVerdicts(given, runs, parseProbeVerdicts(out, runs.length));
      budget.confirmed += r.confirmed;
      budget.dropped += r.dropped;
      return r.findings.map(({ probe, ...f }) => f);
    } catch (e) {
      if (e instanceof HeldError) throw e;
      this.d.log(`[${p.id}] task ${task.num}: a reviewer's test could not be checked (${(e as Error).message.slice(0, 300)})`);
      return plain();
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  }

  /**
   * The specialists the repo policy and the task's workflow ask for on this change, one after another,
   * each told what the reviewers before it reported. One that fails fails the step, like the reviewer:
   * it was asked for, so the change does not go on without it.
   */
  private async specialists(
    p: ProjectConfig,
    task: Task,
    policy: Policy,
    whole: { files: string[]; patch: string },
    patch: string,
    tests: { ok: boolean; output: string },
    review: Review,
    ran: Set<string>,
    budget: ProbeBudget | null = null,
  ): Promise<Review> {
    const { settings } = await this.d.store.workflow(task.id);
    // Once each, unless the workflow asks for every round: after a fix the full reviewer checks their findings.
    const lenses = lensesFor(policy, whole.files, changedLines(whole.patch), settings.specialists).filter((l) => settings.specialistsEveryRound || !ran.has(l.name));
    if (!lenses.length) return review;
    const findings: Finding[] = review.findings.map((f) => ({ ...f, foundBy: 'General' }));
    const said: string[] = [];
    const by: { name: string; findings: number; summary: string }[] = [];
    const asks = await this.asks(task, 'reviewer');
    for (const lens of lenses) {
      const output = await this.withoutAgentConfig(p, task, () => this.agent(p, task, 'review', lensPrompt(task, patch, tests, lens, findings, asks, budget?.left ?? 0), true, undefined, 'specialists', undefined, `${lens.name} reviewer: `));
      await this.d.workspace.reset(this.dirs(p, task).repo);
      let own: ReturnType<typeof parseReview>;
      try {
        own = parseReview(output);
      } catch (e) {
        if (e instanceof HeldError) throw e;
        throw new StepError(`the ${lens.name} reviewer's answer had ${(e as Error).message}`);
      }
      const checked = budget ? await this.probe(p, task, policy, patch, own.findings, budget, `${lens.name} reviewer: `) : own.findings.map(({ probe, ...f }) => f);
      findings.push(...checked.map((f) => ({ ...f, foundBy: lens.name })));
      if (own.summary) said.push(`${lens.name}: ${own.summary}`);
      by.push({ name: lens.name, findings: checked.length, summary: (own.summary ?? '').slice(0, 300) });
    }
    const names = lenses.map((l) => l.name);
    await this.d.store.ledger.recordEvent(p.id, 'task.lenses', { task: task.id, lenses: names, by });
    return { ...review, findings, lenses: names, summary: [review.summary, `Specialist reviewers: ${names.join(', ')}.`, ...said].join('\n\n') };
  }

  /**
   * The Careful workflow's second opinion: a challenger (the other vendor by default) confirms, refutes
   * or downgrades the reviewer's findings and may add serious ones; the reviewer makes the final call on
   * what was refuted. A challenger that fails or cannot run leaves the reviewer's findings as they were.
   */
  private async challenge(
    p: ProjectConfig,
    task: Task,
    preferred: AgentKind | null,
    review: ReturnType<typeof parseReview>,
    patch: string,
    tests: { ok: boolean; output: string },
  ): Promise<ReturnType<typeof parseReview>> {
    const env = this.d.env ?? process.env;
    const { settings } = await this.d.store.workflow(task.id);
    const reviewer = stepSetup(p, settings, 'review');
    // The workflow read here is the task's own, so `preferred` is already in it.
    let who = stepSetup(p, preferred ? { ...settings, challenger: preferred } : settings, 'challenge');
    let note = '';
    const free = who.kind === 'opencode' && who.model !== null && isFreeOpenCodeModel(who.model);
    if (!env[who.credentialEnv] && who.kind !== reviewer.kind && !free) {
      note = `${AGENT_NAME[who.kind]} could not run (${who.credentialEnv} is not set), so a second ${AGENT_NAME[reviewer.kind]} session challenged instead.`;
      who = reviewer;
    }
    const name = AGENT_NAME[who.kind];
    let verdicts: ChallengeVerdict[];
    let added: Finding[];
    try {
      const out = await this.withoutAgentConfig(p, task, () => this.agent(p, task, 'challenge', challengePrompt(task, patch, tests, review.findings), true, who.kind));
      ({ verdicts, added } = parseChallenge(out, review.findings.length));
    } catch (e) {
      if (e instanceof HeldError) throw e;
      const why = `The challenger did not give a usable answer (${(e as Error).message.slice(0, 200)}), so the reviewer's findings stand.`;
      this.d.log(`[${p.id}] task ${task.num}: ${why}`);
      return { ...review, summary: `${review.summary}

${why}` };
    } finally {
      await this.d.workspace.reset(this.dirs(p, task).repo);
    }
    const refuted = verdicts.filter((v) => v.verdict === 'refute');
    let finalCall = new Map<number, { keep: boolean; reason: string }>();
    if (refuted.length) {
      const contested = refuted.map((v) => ({ finding: review.findings[v.finding - 1], reason: v.reason, evidence: v.evidence }));
      try {
        const out = await this.withoutAgentConfig(p, task, () => this.agent(p, task, 'review', finalCallPrompt(task, patch, contested), true, undefined, undefined, undefined, '', { stage: 'review', followUp: finalCallFollowUp(contested) }));
        const byContested = parseFinalCall(out, contested.length);
        finalCall = new Map([...byContested].map(([i, d]) => [refuted[i - 1].finding, d]));
      } catch (e) {
        if (e instanceof HeldError) throw e;
        this.d.log(`[${p.id}] task ${task.num}: the reviewer's final call failed (${(e as Error).message}); refuted findings stay, marked contested`);
      } finally {
        await this.d.workspace.reset(this.dirs(p, task).repo);
      }
    }
    const r = mergeDebate(review.findings, verdicts, added, finalCall);
    await this.d.store.ledger.recordEvent(p.id, 'task.debated', { task: task.id, challenger: who.kind, ...r.counts });
    return { ...review, findings: r.findings, summary: `${review.summary}

${debateSummary(name, r.counts, note)}` };
  }

  /**
   * Runs `f` with the agent config files of the change (.claude, .mcp.json, ...) moved out of the
   * working copy, so the change under review cannot set the reviewer's hooks, tools or instructions.
   */
  private async withoutAgentConfig<T>(p: ProjectConfig, task: Task, f: () => Promise<T>): Promise<T> {
    const { base, repo } = this.dirs(p, task);
    const aside = path.join(base, 'agent-config-aside');
    fs.rmSync(aside, { recursive: true, force: true });
    const moved: string[] = [];
    for (const name of AGENT_CONFIG_PATHS) {
      const from = path.join(repo, name);
      if (!fs.existsSync(from)) continue;
      fs.mkdirSync(aside, { recursive: true });
      fs.renameSync(from, path.join(aside, name));
      moved.push(name);
    }
    try {
      return await f();
    } finally {
      for (const name of moved) {
        fs.rmSync(path.join(repo, name), { recursive: true, force: true }); // anything made in its place while hidden
        fs.renameSync(path.join(aside, name), path.join(repo, name));
      }
      fs.rmSync(aside, { recursive: true, force: true });
    }
  }

  /** Runs one part of the proof; a failure is logged and gives `fallback`, never stops the task. */
  private async proofStep<T>(p: ProjectConfig, task: Task, what: string, f: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await f();
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.num}: proof (${what}) failed: ${(e as Error).message}`);
      return fallback;
    }
  }

  private setViews(taskId: number, views: UiView[]): Promise<void> {
    return this.d.store.setCursor(`ui_views:${taskId}`, JSON.stringify(views));
  }

  private async views(taskId: number): Promise<UiView[]> {
    const saved = await this.d.store.getCursor(`ui_views:${taskId}`);
    // A task built before the visual check has no list: open its plan's pages.
    return saved ? JSON.parse(saved) : (await this.d.store.extras(taskId)).planPages.map((x) => ({ path: x, steps: [] }));
  }

  /**
   * For UI changes, when the policy sets it up: opens the changed screens before and after the change and
   * measures them. Never stops the task on its own: when it cannot run, the PR says so.
   */
  private async visualCheck(p: ProjectConfig, task: Task, policy: Policy, files: string[]): Promise<ProofParts['shots']> {
    if (!policy.proof.screenshots || !uiTouched(files, policy.proof.screenshots.uiPaths)) return null;
    const runId = await this.d.store.startRun({ taskId: task.id, role: 'visual', runner: 'docker', startedAt: new Date().toISOString() });
    const r = await this.screenshots(p, task, policy, await this.views(task.id));
    const failed = !r || 'error' in r;
    const summary = failed ? `did not run: ${r?.error ?? 'not set up'}` : r.problems.length ? r.problems.map((x) => `${x.view}: ${problemText(x)}`).join('; ') : `${r.checked} screen${r.checked === 1 ? '' : 's'} checked, nothing new is cut off or sticks out`;
    // Exit code 2: it could not run, which is not the same as finding a problem.
    await this.d.store.finishRun(runId, { exitCode: failed ? 2 : r.problems.length ? 1 : 0, ok: !failed && !r.problems.length, summary: summary.slice(0, 500), usage: null, transcriptPath: null });
    return r;
  }

  /** The visual check as the reviewer gets it: pictures mounted in its container, and what was measured. */
  private screensFor(p: ProjectConfig, task: Task, v: ProofParts['shots']): { prompt: ReviewScreens; images: { dir: string; files: string[] } } | undefined {
    if (!v || 'error' in v || !v.shots.length) return undefined;
    const dir = path.join(this.dirs(p, task).base, 'shots-out');
    const shots = v.shots.map((s) => ({ file: path.relative(dir, s.file).split(path.sep).join('/'), page: s.page, width: s.width, side: s.side }));
    return {
      prompt: { shots: shots.map((s) => ({ ...s, file: `${IMAGES_DIR}/${s.file}` })), problems: v.problems.map((x) => `${x.view}: ${problemText(x)}`), notes: v.notes },
      images: { dir, files: shots.map((s) => s.file) },
    };
  }

  private async screenshots(p: ProjectConfig, task: Task, policy: Policy, views: UiView[]): Promise<ProofParts['shots']> {
    const settings = policy.proof.screenshots;
    if (!settings) return null;
    const { base, repo } = this.dirs(p, task);
    const before = path.join(base, 'shots-before');
    const after = path.join(base, 'shots-after');
    const out = path.join(base, 'shots-out');
    try {
      for (const d of [before, after, out]) fs.rmSync(d, { recursive: true, force: true });
      const defaultBranch = await this.baseFor(p, task);
      await this.d.workspace.clone({ apiUrl: p.apiUrl, repo: p.repo, branch: defaultBranch, token: (await this.tokenOrNull(p, 'read')) ?? undefined, dir: before });
      await copyTree(repo, after, this.d.sandbox);
      return await takeScreenshots({ sandbox: this.d.sandbox, before, after, out, settings, installCommand: policy.pipeline.installCommand, views });
    } catch (e) {
      return { error: (e as Error).message.slice(0, 300) };
    } finally {
      for (const d of [before, after]) fs.rmSync(d, { recursive: true, force: true });
    }
  }

  private proofDir(p: ProjectConfig, tag: string): string {
    return path.join(projectWorkspace(this.d.cfg, p.id), 'proof-branch', tag);
  }

  /** masna/proof is shared by every task of a project: a push that loses the lease is tried again on the new tip. */
  private async publish(o: Parameters<PipelineDeps['workspace']['publish']>[0]): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.d.workspace.publish(o);
      } catch (e) {
        if (attempt >= 3) throw e;
      }
    }
  }

  /** Puts the shots on masna/proof and beside the factory for the dashboard; gives what the PR shows. */
  private async publishShots(p: ProjectConfig, task: Task, token: string, commit: string | null, s: ProofParts['shots']): Promise<Proof['screenshots']> {
    if (!s || 'error' in s) return s;
    const folder = `${task.id}/${commit ? commit.slice(0, 7) : 'untested'}`;
    const shots: ProofShot[] = s.shots.map((x) => ({ page: x.page, width: x.width, side: x.side, path: `${folder}/${x.slug}-${x.width}-${x.side}.png` }));
    const { notes, checked } = s;
    const problems = s.problems.map((x) => ({ view: x.view, text: problemText(x) }));
    if (!shots.length) return { shots, problems, notes, checked };
    const local = path.join(this.d.cfg.home, 'proof', String(task.id));
    fs.rmSync(local, { recursive: true, force: true });
    fs.mkdirSync(local, { recursive: true });
    s.shots.forEach((x, i) => fs.copyFileSync(x.file, path.join(local, path.basename(shots[i].path))));
    try {
      await this.publish({
        apiUrl: p.apiUrl, repo: p.repo, dir: this.proofDir(p, `task-${task.id}`), token,
        add: Object.fromEntries(s.shots.map((x, i) => [shots[i].path, x.file])), remove: [`${task.id}/`], squash: false, message: `Proof for task ${task.num}`,
      });
    } catch (e) {
      return { shots: [], problems, checked, notes: [...notes, `the pictures could not be published to ${PROOF_BRANCH}: ${(e as Error).message.slice(0, 200)}`] };
    }
    return { shots, problems, notes, checked };
  }

  /**
   * Removes the images of a task that ended without a PR. A PR's description links them by path on
   * masna/proof, merged or closed, so once a task has a PR they stay.
   */
  private async dropShots(p: ProjectConfig, task: Task): Promise<void> {
    if (task.prNumber) return;
    const taskId = task.id;
    const token = await this.tokenOrNull(p, 'push');
    if (!token) return;
    try {
      await this.publish({ apiUrl: p.apiUrl, repo: p.repo, dir: this.proofDir(p, `task-${taskId}`), token, add: {}, remove: [`${taskId}/`], squash: false, message: `Remove proof for task ${task.num}` });
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.num}: could not remove its proof images: ${(e as Error).message}`);
    }
    fs.rmSync(path.join(this.d.cfg.home, 'proof', String(taskId)), { recursive: true, force: true });
  }

  /** Once a week, rewrites masna/proof as one commit so replaced and removed images leave its history. */
  async compactProof(now = Date.now()): Promise<void> {
    const last = Date.parse((await this.d.store.getCursor('proof_compacted_at')) ?? '');
    if (Number.isFinite(last) && now - last < PROOF_COMPACT_MS) return;
    await this.d.store.setCursor('proof_compacted_at', new Date(now).toISOString());
    for (const p of this.d.cfg.projects.filter((x) => x.pipeline)) {
      const token = await this.tokenOrNull(p, 'push');
      if (!token) continue;
      try {
        await this.publish({ apiUrl: p.apiUrl, repo: p.repo, dir: this.proofDir(p, 'compact'), token, add: {}, remove: [], squash: true, message: 'Proof images (compacted)' });
      } catch (e) {
        this.d.log(`[${p.id}] could not compact ${PROOF_BRANCH}: ${(e as Error).message}`);
      }
    }
  }

  private async fix(p: ProjectConfig, task: Task): Promise<void> {
    if (await this.d.store.getCursor(stepRunKey(task.id))) return this.prepareStep(p, task);
    if (isCiFix(task)) return this.fixCi(p, task);
    if (isConflictFix(task)) return this.resolveConflict(p, task);
    await this.requireDocker();
    const { repo } = this.dirs(p, task);
    await this.adopt(p, task, repo);
    const before = await this.proofStep(p, task, 'tree hash', () => this.d.workspace.treeHash(repo), null);
    await this.rewriteTests(p, task);
    const extras = await this.d.store.extras(task.id);
    // Review comments from a person on the PR are the PR-comments step; the reviewer's findings are Fix.
    const step: ModelStep = task.findings.some((f) => f.author) ? 'pr_comments' : 'fix';
    // A round a person asked for in Masna is recorded as theirs.
    const askedBy = task.findings.find((f) => f.askedBy)?.askedBy;
    // A dismissed finding is not fixed, unless the person asked for it since.
    const standing = new Set(await this.standing(task.id, task.findings));
    // A round a person asked for fixes what they picked; the workflow's own rounds fix what blocks.
    const todo = task.findings.filter((f) => (askedBy ? f.askedBy : standing.has(f) && (f.severity === 'blocking' || f.author)));
    const blocks = (f: Finding) => f.severity === 'blocking' || Boolean(f.askedBy);
    if (step === 'fix' && task.findings.some(blocks) && !todo.some(blocks)) {
      await this.d.store.setCursor(settledKey(task.id), '1');
      await this.moved(p, await this.d.store.transition(task.id, ['fixing'], 'reviewing', { attempts: 0 }, { type: 'task.findings_settled' }));
      return;
    }
    const { policy } = await this.d.loadPolicy(p);
    const visual = Boolean(policy.proof.screenshots) && (await this.d.store.workflow(task.id)).settings.screenshots;
    const views0 = visual ? await this.views(task.id) : undefined;
    const rules = await this.testRules(task.id);
    const asks = await this.asks(task, 'writer');
    const output = await this.agent(p, task, 'fix', fixPrompt(task, todo, extras.planSteps, views0, rules, asks), false, undefined, step, undefined, '', { stage: 'fix', followUp: fixFollowUp(todo, extras.planSteps, views0, rules, asks) });
    const views = visual ? parseViews(output) : null;
    if (views?.length) await this.setViews(task.id, views);
    const fixed = parseDeviations(output);
    if (step === 'pr_comments') {
      // The fix agent's note per comment goes into Masna's reply once the fix is pushed.
      const notesKey = `pr_feedback_notes:${task.id}`;
      const notes: Record<string, string> = JSON.parse((await this.d.store.getCursor(notesKey)) || '{}');
      for (const n of parseCommentNotes(output)) {
        const id = todo[n.finding - 1]?.comment;
        if (id) notes[id] = n.note;
      }
      await this.d.store.setCursor(notesKey, JSON.stringify(notes));
    }
    if (await this.disputed(p, task, output, 'fixing')) return;
    // Latest reason per step wins.
    const merged = new Map(extras.deviations.map((d) => [d.step, d]));
    for (const d of fixed) merged.set(d.step, d);
    await this.d.store.setExtras(task.id, { deviations: [...merged.values()].sort((a, b) => a.step - b.step) });
    const fixedEvent = { type: 'task.fixed', payload: { round: task.fixRounds + 1, ...(askedBy ? { asked_by: askedBy } : {}) } };
    // Another round on the same code and findings would end the same way, so the person decides.
    if (step === 'fix') {
      const after = before && (await this.proofStep(p, task, 'tree hash', () => this.d.workspace.treeHash(repo), null));
      const unchanged = Boolean(after) && after === before;
      const cannot = parseBlocked(output).flatMap((b) => (todo[b.finding - 1] ? [{ finding: todo[b.finding - 1], reason: b.reason }] : []));
      if (unchanged || cannot.length) {
        if (!unchanged) await this.pushRound(p, task);
        await this.d.store.update(task.id, { fixRounds: task.fixRounds + 1 }, fixedEvent);
        const reason = stopReason(cannot);
        await this.moved(p, await this.d.store.transition(task.id, ['fixing'], 'stuck', { stuckReason: reason, resumeState: 'fixing', attempts: 0 }, { type: 'task.stuck', payload: { reason: 'no progress', from: 'fixing' } }));
        return;
      }
    }
    await this.moved(p, await this.d.store.transition(task.id, ['fixing'], 'reviewing', { fixRounds: task.fixRounds + 1, attempts: 0 }, fixedEvent));
  }

  /** If a person pushed to the task's branch since the factory did, carry on from their commits. */
  private async adopt(p: ProjectConfig, task: Task, repo: string): Promise<void> {
    if (!task.branch) return;
    const token = await this.tokenOrNull(p, 'push');
    if (!token) return;
    const remote = await this.d.workspace.fetchBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: task.branch, token });
    if (remote && !(await this.d.workspace.isAncestor(repo, remote))) {
      const before = await this.d.workspace.treeHash(repo);
      await this.d.workspace.resetTo(repo, remote);
      // Your commits are yours to make: what you changed in the tests becomes the locked version.
      const yours = (await this.d.workspace.changedSince(repo, before)).filter(lock.isTestSupportPath);
      const state = await this.testState(task.id);
      if (yours.length) await this.setTestState(task.id, { ...state, yours: [...new Set([...state.yours, ...yours])] });
      await this.relock(p, task);
      await this.d.store.update(task.id, {}, { type: 'task.adopted', payload: { branch: task.branch, sha: remote } });
    }
  }

  /**
   * Files the change touches that the approved plan did not list. Each is a minor finding on the PR, so a
   * person sees work outside the plan (it can collide with other PRs); a lock file next to a planned
   * manifest does not count, and neither do the tests written first: the writer chose their names after
   * the plan, and they are locked. When an approval rule guards some of them, their approvers are named and it
   * is said once on the Linear issue.
   */
  private async drift(p: ProjectConfig, task: Task, policy: Policy, files: string[]): Promise<Finding[]> {
    if (!task.planFiles.length) {
      // No plan named any files (planning is off), so nothing was signed off before the build.
      const guarded = files.filter((f) => requiredApprovers(policy, [f]) !== null);
      if (!guarded.length) return [];
      const who = requiredApprovers(policy, guarded) ?? [];
      return [{ severity: 'minor', priority: 2, message: `The change touches guarded files and no plan was approved first: ${guarded.join(', ')}. Their approvers (${who.join(', ')}) should look at this PR.` }];
    }
    // A step the person approved is signed off, whatever the plan listed.
    const approved = new Set((await this.manualSteps(task.id)).filter((s) => s.status === 'done').flatMap((s) => s.files));
    const key = driftKey(task.id);
    const seen: string[] = JSON.parse((await this.d.store.getCursor(key)) || '[]');
    const state = await this.testState(task.id);
    const written = new Set([...Object.keys(state.files), ...Object.keys(state.hidden)]);
    const all = [...new Set([...seen, ...files.filter((f) => !task.planFiles.includes(f) && !lockOfPlanned(f, task.planFiles))])].filter((f) => !written.has(f) && !approved.has(f)).sort();
    await this.d.store.setCursor(key, JSON.stringify(all));
    if (!all.length) return [];
    const guarded = all.filter((f) => requiredApprovers(policy, [f]) !== null);
    const plain = all.filter((f) => !guarded.includes(f));
    const out: Finding[] = [];
    if (plain.length) {
      out.push({ severity: 'minor', priority: 2, message: `The change touches files the approved plan did not list: ${plain.join(', ')}. Check they belong in this change.` });
    }
    if (guarded.length) {
      const who = requiredApprovers(policy, guarded) ?? [];
      const note = `The build changed guarded files the approved plan did not list: ${guarded.join(', ')}. Their approvers (${who.join(', ')}) should look at this PR.`;
      const noted = `drift_noted:${task.id}`;
      if ((await this.d.store.getCursor(noted)) !== guarded.join(',')) {
        await this.d.store.setCursor(noted, guarded.join(','));
        await this.tellLinear(p, task, { comment: note });
      }
      out.push({ severity: 'minor', priority: 2, message: note });
    }
    return out;
  }

  private async orphanedPr(task: Task, pr: Pick<Task, 'branch' | 'prNumber' | 'prUrl'>): Promise<void> {
    await this.d.store.update(task.id, pr, { type: 'task.pr_after_cancel', payload: { pr: pr.prNumber } });
    this.d.log(`[${task.project}] task ${task.num}: PR #${pr.prNumber} was opened just as the task was cancelled; close it on GitHub if it is not wanted`);
  }

  /** The approver as a PR names them: a username or a name, never an email address. */
  private approverName(task: Task): string {
    if (!task.approvedBy) return 'unknown';
    // On a one-person setup, whoever approves on the dashboard or in the CLI is you.
    const you = task.approvedVia === 'dashboard' && this.d.cfg.deployment === 'individual' ? yourLogin(this.d.cfg, this.d.cfg.projects.find((x) => x.id === task.project)) : null;
    return publicName(task.approvedBy, you);
  }

  /** A branch from before tasks had numbers may hold this name already: then the id is added. */
  private async newBranch(task: Task): Promise<string> {
    const name = branchName(task);
    return (await this.d.store.list()).some((t) => t.id !== task.id && t.branch === name) ? `${name}-${task.id}` : name;
  }

  private async openPr(p: ProjectConfig, task: Task, draft: boolean, review: { summary: string; purpose?: string; changes?: string[] }, findings: Finding[], parts: ProofParts): Promise<Pick<Task, 'branch' | 'prNumber' | 'prUrl'>> {
    const token = await this.tokenOrStuck(p, 'push');
    const { defaultBranch } = await this.d.loadPolicy(p);
    const writer = this.d.writerFor(p, token);
    await this.requireProtected(p, task, writer, defaultBranch);
    const { repo } = this.dirs(p, task);
    const branch = task.branch ?? (await this.newBranch(task));
    // Hidden tests join the repository once the change is ready; a draft keeps them out, so a retry cannot read them.
    const state = await this.testState(task.id);
    if (!draft && Object.keys(state.hidden).length) {
      const { hidden, vault } = this.dirs(p, task);
      lock.restore(repo, hidden, state.hidden);
      const added = lock.keep(repo, vault, Object.keys(state.hidden));
      await this.setTestState(task.id, { ...state, files: { ...state.files, ...added }, hidden: {} });
    }
    const diff = await this.commitAndPush(p, task, branch, token);
    const pushed = await this.d.workspace.head(repo);
    const addressed: PrComment[] = JSON.parse((await this.d.store.getCursor(`pr_feedback_addressed:${task.id}`)) || '[]');
    const extras = await this.d.store.extras(task.id);
    let commit: string | null | undefined;
    const proof = await this.proofStep(p, task, 'pr section', async () => {
      const head = await this.d.workspace.head(repo);
      // Pinned only when the pushed commit holds exactly the files the tests ran on.
      commit = parts.receipt && (await this.d.workspace.treeOf(repo)) === parts.receipt.testedTree ? head : null;
      const record: Proof = {
        taskId: task.id, commit, receipt: parts.receipt, checklist: parts.checklist, hasSteps: parts.hasSteps, deviations: parts.deviations,
        screenshots: await this.publishShots(p, task, token, commit, parts.shots), createdAt: new Date().toISOString(),
      };
      await new ProofStore(this.d.store.db).save(record);
      return renderProof(record, { blob: (f, lines) => blobUrl(p.apiUrl, p.repo, head, f, lines), image: (f) => proofImageUrl(p.apiUrl, p.repo, f) }, head);
    }, null);
    const body = renderPrBody({
      task, approver: this.approverName(task), draft, review, findings, addressed, deviations: parts.deviations,
      planSteps: extras.planSteps.length, planFiles: task.planFiles.length, receipt: parts.receipt, testedCommit: commit,
      shots: parts.shots, localCi: parts.localCi, proof, manual: await this.personSteps(task.id), testFirst: await this.writtenFirst(task.id, parts.receipt), blob: (f, lines) => blobUrl(p.apiUrl, p.repo, pushed, f, lines),
    });
    if (task.prNumber) {
      await writer.updatePullRequest(task.prNumber, { body });
      // A later round can change the verdict: a clean review readies a draft, a blocking one drafts it again.
      await writer.setDraft(task.prNumber, draft);
      await this.replyFixPushed(p, task, task.prNumber, pushed, diff.files, draft);
      return { branch, prNumber: task.prNumber, prUrl: task.prUrl };
    }
    const pr = await writer.createPullRequest({ head: branch, base: defaultBranch, title: task.title, body, draft });
    return { branch, prNumber: pr.number, prUrl: pr.url };
  }

  /** The push token could push anywhere it is allowed to; a protected default branch is what stops that. */
  /** The branch a task works against: what its pull request targets, or the project's base branch before there is one. */
  private async baseFor(p: ProjectConfig, task: Task): Promise<string> {
    if (task.prNumber && this.d.prBase) return this.d.prBase(p, task.prNumber);
    return (await this.d.loadPolicy(p)).defaultBranch;
  }

  private async requireProtected(p: ProjectConfig, task: Task, writer: ReturnType<PipelineDeps['writerFor']>, defaultBranch: string): Promise<void> {
    if (await writer.branchProtected(defaultBranch)) return;
    if (!p.allowUnprotectedBranch) {
      throw new StuckError(`the branch ${defaultBranch} of ${p.repo} is not protected. Protect it (require a pull request) or turn on “Push to an unprotected branch” in the project's settings, then press Retry.`);
    }
    // Testing allowance: go on, but keep a record that this push had no branch protection behind it.
    this.d.log(`[${p.id}] task ${task.num}: ${defaultBranch} is not protected; pushing anyway (allow-unprotected-branch is on)`);
    await this.d.store.ledger.recordEvent(p.id, 'task.unprotected_push', { taskId: task.id, defaultBranch });
  }

  /** Commits what is not committed yet and pushes the task's branch, never over someone else's commits. */
  private async commitAndPush(p: ProjectConfig, task: Task, branch: string, token: string): Promise<{ files: string[] }> {
    const { repo } = this.dirs(p, task);
    const diff = await this.d.workspace.diff(repo);
    if (diff.files.length) {
      const author = await this.access(p).author().catch(() => undefined);
      await this.d.workspace.commitAll(repo, `${task.title}\n\nMasna task ${task.linearKey ?? `#${task.num}`}.`, author);
    }
    const remote = await this.d.workspace.fetchBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch, token });
    if (remote && !(await this.d.workspace.isAncestor(repo, remote))) {
      throw new StuckError(`someone pushed to ${branch} after Masna did. Press Retry to carry on from their commits.`);
    }
    await this.d.workspace.push({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch, token, expect: remote });
    return diff;
  }

  /**
   * A fix round of a task that already has a pull request: the PR gets the code as it now is. It is a
   * draft until the review passes, so code nobody passed can never be merged.
   */
  private async pushRound(p: ProjectConfig, task: Task): Promise<void> {
    if (!task.prNumber || !task.branch || task.source === 'pr') return;
    const token = await this.tokenOrStuck(p, 'push');
    const writer = this.d.writerFor(p, token);
    await this.requireProtected(p, task, writer, await this.baseFor(p, task));
    await writer.setDraft(task.prNumber, true);
    await this.commitAndPush(p, task, task.branch, token);
  }

  private async fail(p: ProjectConfig, task: Task, e: Error): Promise<void> {
    const msg = e.message.slice(0, 600);
    this.d.log(`[${p.id}] task ${task.num} (${task.state}): ${msg}`);
    const s = this.d.store;
    // Cancel stops the agent, which then reads as a failed step of a task that is over.
    const now = (await s.get(task.id))?.state;
    // The same for Back to plan.
    if (now === 'cancelled' || (now === 'plan_review' && task.state !== 'planning')) return;
    const attempts = task.attempts + 1;
    if (e instanceof StuckError || attempts >= MAX_ATTEMPTS) {
      const t = await s.transition(task.id, [task.state], 'stuck', { stuckReason: msg, resumeState: task.state, attempts: 0 }, {
        type: 'task.stuck',
        payload: { from: task.state, reason: msg },
      });
      await this.moved(p, t);
      return;
    }
    await s.update(task.id, { attempts }, { type: 'task.step_failed', payload: { state: task.state, attempt: attempts, error: msg } });
    await this.d.enqueue(task.id, RETRY_DELAY_MS);
  }

  // --- human decisions --------------------------------------------------------

  private async policyFor(p: ProjectConfig): Promise<Policy | { error: string }> {
    try {
      return (await this.d.loadPolicy(p)).policy;
    } catch (e) {
      return { error: `could not read the policy: ${(e as Error).message}` };
    }
  }

  /** `planHash`, when given, must match the current plan: an approval is for the plan the person read. */
  async approve(taskId: number, actor: Actor, planHash?: string): Promise<ApprovalResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return { ok: false, need: [], reason: 'no such task' };
    if (task.state !== 'plan_review') return { ok: false, need: [], reason: `the task is ${task.state.replace('_', ' ')}, not waiting for approval` };
    const p = this.project(task);
    const policy = await this.policyFor(p);
    if ('error' in policy) return { ok: false, need: [], reason: policy.error };
    const r = await approveTask(this.d.store, policy, task, actor, 'dashboard', planHash);
    if (r.ok) await this.moved(p, r.task);
    return r;
  }

  async revise(taskId: number, notes: string, actor: Actor, planHash?: string): Promise<ApprovalResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return { ok: false, need: [], reason: 'no such task' };
    if (task.state !== 'plan_review') return { ok: false, need: [], reason: `the task is ${task.state.replace('_', ' ')}, not waiting for approval` };
    const p = this.project(task);
    const policy = await this.policyFor(p);
    if ('error' in policy) return { ok: false, need: [], reason: policy.error };
    const r = await reviseTask(this.d.store, policy, task, notes, actor, 'dashboard', planHash);
    if (r.ok) await this.moved(p, r.task);
    return r;
  }

  // --- steps agents may not make while building ----------------------------------

  async manualSteps(taskId: number): Promise<ManualStep[]> {
    return JSON.parse((await this.d.store.getCursor(manualStepsKey(taskId))) || '[]');
  }

  /** The steps the PR tells the person about; a task planned before steps were kept has only the plan's list. */
  private async personSteps(taskId: number): Promise<string[]> {
    const steps = await this.manualSteps(taskId);
    return steps.length ? steps.filter((s) => !s.files.length).map((s) => s.text) : (await this.planLimitsOf(taskId)).manual;
  }

  private async saveSteps(taskId: number, steps: ManualStep[]): Promise<void> {
    await this.d.store.setCursor(manualStepsKey(taskId), JSON.stringify(steps));
  }

  /** With the PR open, sends the task to prepare its next step, one at a time: the next waits for this approval. */
  private async nextStep(p: ProjectConfig, task: Task): Promise<Task> {
    if (task.source === 'pr' || !task.branch || !task.prNumber) return task;
    const steps = await this.manualSteps(task.id);
    const i = steps.findIndex((s) => s.status === 'todo');
    if (i < 0 || steps.some((s) => s.status === 'prepared')) return task;
    await this.d.store.setCursor(stepRunKey(task.id), String(i));
    const t = await this.d.store.transition(task.id, ['pr_open'], 'fixing', { attempts: 0 }, { type: 'task.step_preparing', payload: { step: i + 1 } });
    if (!t) return task;
    await this.tellLinear(p, t);
    await this.d.enqueue(t.id, 0);
    return t;
  }

  /** A clean copy of the task's branch as it is on GitHub. */
  private async onBranch(p: ProjectConfig, task: Task): Promise<{ repo: string; token: string; remote: string; defaultBranch: string }> {
    const token = await this.tokenOrStuck(p, 'push');
    const defaultBranch = await this.baseFor(p, task);
    const { repo } = this.dirs(p, task);
    if (!fs.existsSync(repo)) {
      fs.mkdirSync(path.dirname(repo), { recursive: true });
      await this.d.workspace.clone({ apiUrl: p.apiUrl, repo: p.repo, branch: defaultBranch, token, dir: repo });
    }
    const remote = await this.d.workspace.fetchBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: task.branch!, token });
    if (!remote) throw new StuckError(`the branch ${task.branch} is no longer on ${p.repo}`);
    await this.d.workspace.resetTo(repo, remote);
    return { repo, token, remote, defaultBranch };
  }

  private readStepFile(repo: string, file: string): string | null {
    return lock.isPlainFile(repo, file) ? fs.readFileSync(path.join(repo, file), 'utf8') : null;
  }

  /** The agent writes the step's files; Masna keeps what they would become and pushes nothing. */
  private async prepareStep(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    const i = Number(await this.d.store.getCursor(stepRunKey(task.id)));
    const steps = await this.manualSteps(task.id);
    const step = steps[i];
    if (step?.status === 'todo') {
      const { repo, remote } = await this.onBranch(p, task);
      const before = Object.fromEntries(step.files.map((f) => [f, this.readStepFile(repo, f)]));
      const output = await this.agent(p, task, 'fix', stepPrompt(task, step), false, undefined, 'fix', undefined, `step ${i + 1}`, { stage: 'fix', fresh: true });
      const touched = (await this.d.workspace.diff(repo)).files;
      const outside = touched.filter((f) => !step.files.includes(f));
      if (outside.length) await this.d.workspace.restorePaths(repo, remote, outside);
      const contents = Object.fromEntries(step.files.map((f) => [f, this.readStepFile(repo, f)]));
      if (step.files.every((f) => contents[f] === before[f])) {
        steps[i] = { ...step, status: 'yours', note: `Masna could not prepare this: ${output.trim().slice(0, 600) || 'the agent changed nothing'}` };
      } else {
        const { patch } = await this.d.workspace.diff(repo);
        steps[i] = { ...step, status: 'prepared', patch: patch.slice(0, 60_000), contents, before, hash: stepHash(contents) };
      }
      await this.d.workspace.resetTo(repo, remote);
      await this.saveSteps(task.id, steps);
    }
    await this.d.store.setCursor(stepRunKey(task.id), '');
    const t = await this.d.store.transition(task.id, ['fixing'], 'pr_open', { attempts: 0 }, {
      type: 'task.step_prepared', payload: { step: i + 1, ready: steps[i]?.status === 'prepared' },
    });
    await this.moved(p, t);
    await this.d.recheckPr?.(p.id, task.prNumber!);
  }

  /** What the person says about one step: push the prepared version, prepare it again, or that it is done. */
  async manualStep(taskId: number, index: number, what: 'approve' | 'redo' | 'done', actor: Actor, o: { hash?: string; note?: string } = {}): Promise<AskResult> {
    const refuse = (status: number, reason: string): AskResult => ({ ok: false, status, reason });
    if (this.busy.has(taskId)) return refuse(409, 'Masna is working on this task. Try again when it is done.');
    this.busy.add(taskId);
    let moved: { p: ProjectConfig; task: Task };
    try {
      const task = await this.d.store.get(taskId);
      const steps = await this.manualSteps(taskId);
      const step = steps[index];
      if (!task || !step) return refuse(404, 'No such step.');
      const again = what === 'redo' && step.files.length > 0 && (task.state === 'pr_open' || task.state === 'stuck');
      if (step.status === 'done' && !again) return refuse(409, 'This step is already done.');
      if (task.state !== 'pr_open' && !again) return refuse(409, `The task is ${task.state.replace('_', ' ')}. Steps are handled while its pull request is open.`);
      const p = this.project(task);
      if (what === 'done') {
        steps[index] = { text: step.text, files: step.files, status: 'done', note: 'Done by you.' };
      } else if (what === 'redo') {
        if (!step.files.length) return refuse(409, 'This step is yours to do: Masna writes only CI configuration.');
        steps[index] = { text: step.text, files: step.files, status: 'todo', note: o.note?.trim().slice(0, 2000) || step.note };
      } else {
        if (step.status !== 'prepared' || !step.contents || !step.before) return refuse(409, 'There is nothing prepared to approve.');
        if (o.hash !== step.hash) return refuse(409, 'This step changed after you looked. Look at it again, then approve.');
        const { repo, token, remote, defaultBranch } = await this.onBranch(p, task);
        if (step.files.some((f) => this.readStepFile(repo, f) !== step.before![f])) {
          steps[index] = { text: step.text, files: step.files, status: 'todo' };
          await this.saveSteps(taskId, steps);
          await this.nextStep(p, task);
          return refuse(409, 'The branch changed these files since Masna prepared them, so it is preparing them again.');
        }
        for (const [f, text] of Object.entries(step.contents)) {
          if (!step.files.includes(f) || !preparable(f)) return refuse(409, `Masna does not write ${f}.`);
          if (text === null) fs.rmSync(path.join(repo, f), { force: true });
          else lock.place(repo, f, Buffer.from(text));
        }
        await this.requireProtected(p, task, this.d.writerFor(p, token), defaultBranch);
        const author = await this.access(p).author().catch(() => undefined);
        await this.d.workspace.commitAll(repo, `ci: ${step.text.slice(0, 60)}\n\nMasna task ${task.linearKey ?? `#${task.num}`}, a step approved in Masna.`, author);
        try {
          await this.d.workspace.push({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: task.branch!, token, expect: remote });
        } catch (e) {
          await this.d.workspace.resetTo(repo, remote);
          const msg = (e as Error).message;
          return refuse(502, /workflows? (permission|scope)/i.test(msg)
            ? 'GitHub refused the push: the Masna GitHub App may not write workflow files yet. Give it the Workflows permission (read and write) in the App settings, accept it on the repository, then approve again.'
            : `The push failed: ${msg.slice(0, 300)}`);
        }
        steps[index] = { text: step.text, files: step.files, status: 'done', note: 'Pushed by Masna after your approval.' };
      }
      await this.saveSteps(taskId, steps);
      let now = task;
      if (task.state === 'stuck') {
        await this.setCiState(task.id, { ...(await this.ciState(task.id)), stuck: false });
        now = (await this.d.store.transition(task.id, ['stuck'], 'pr_open', { stuckReason: null, resumeState: null, attempts: 0 }, { type: 'task.retried', payload: { by: actor.email, resume: 'pr_open' } })) ?? task;
      }
      await this.d.store.ledger.recordEvent(p.id, `task.step_${what === 'approve' ? 'pushed' : what === 'redo' ? 'redo' : 'done'}`, { task: taskId, step: index + 1, by: actor.email });
      moved = { p, task: now };
    } catch (e) {
      return refuse(502, (e as Error).message);
    } finally {
      this.busy.delete(taskId);
    }
    await this.nextStep(moved.p, moved.task);
    return { ok: true, task: (await this.d.store.get(taskId))! };
  }

  /** Resumes a stuck task. After the fix limit, a retry grants the workflow's fix rounds again (at least 1). */
  /** `rounds` is how many fix rounds a hint allows; a plain Retry gives the workflow's again when they ran out. */
  async retry(taskId: number, by = 'dashboard', rounds?: number): Promise<Task | null> {
    const task = await this.d.store.get(taskId);
    if (!task || task.state !== 'stuck') return null;
    const p = this.project(task);
    const resume: TaskState = task.resumeState && AUTOMATIC_STATES.includes(task.resumeState) ? task.resumeState : 'planning';
    const more = retryRounds((await this.d.store.workflow(task.id)).settings.fixRounds);
    const grant = resume !== 'fixing' ? task.fixGrant : rounds !== undefined ? task.fixRounds + rounds : task.fixRounds >= task.fixGrant ? task.fixGrant + more : task.fixGrant;
    if (resume === 'fixing' && isCiFix(task)) {
      // A retry after the CI fix loop handed over: the workflow's CI fix rounds start again.
      const st = await this.ciState(task.id);
      await this.setCiState(task.id, { ...st, rounds: 0, stuck: false });
    }
    if (resume === 'fixing' && isConflictFix(task)) await this.setConflictState(task.id, { rounds: 0 });
    const t = await this.d.store.transition(task.id, ['stuck'], resume, { stuckReason: null, resumeState: null, attempts: 0, fixGrant: grant }, {
      type: 'task.retried',
      payload: { by, resume, fix_grant: grant, ...(grant > task.fixGrant ? { more: grant - task.fixGrant } : {}) },
    });
    return this.moved(p, t);
  }

  // --- what a person asks once there is a pull request ----------------------------

  private async personNotes(taskId: number): Promise<PersonNote[]> {
    return JSON.parse((await this.d.store.getCursor(notesKey(taskId))) || '[]');
  }

  /** The findings of a task that the person said are not a problem, oldest first. */
  async dismissed(taskId: number): Promise<Dismissed[]> {
    return JSON.parse((await this.d.store.getCursor(dismissedKey(taskId))) || '[]');
  }

  /** The person's notes and dismissed findings as a part of an agent's prompt. The fix agent is not told twice a note that is this round's finding. */
  private async asks(task: Task, reader: 'writer' | 'reviewer'): Promise<string> {
    const now = new Set(reader === 'writer' ? task.findings.filter((f) => f.note).map((f) => f.message) : []);
    const notes = (await this.personNotes(task.id)).filter((n) => !now.has(n.text));
    return asksBlock(notes, reader === 'reviewer' ? await this.dismissed(task.id) : [], reader);
  }

  /**
   * Why this task's pull request cannot be handed back to an agent, from what Masna itself knows
   * (Docker and GitHub are asked only when the person presses the button); null when it can.
   * Masna pushes only to pull requests it opened, so a review of your own PR is always refused.
   */
  private fixBlocked(task: Task): { status: number; reason: string } | null {
    if (task.source === 'pr') return { status: 409, reason: 'Masna did not open this pull request, so it does not change its code.' };
    if (AUTOMATIC_STATES.includes(task.state)) return { status: 409, reason: 'An agent is already working on this task.' };
    // A task stuck on its review or a fix round takes one too; one stuck on CI or a conflict has its own loop.
    const stuckOnFix = task.state === 'stuck' && (task.resumeState === 'fixing' || task.resumeState === 'reviewing') && !isCiFix(task) && !isConflictFix(task);
    if (task.state !== 'pr_open' && !stuckOnFix) return { status: 409, reason: `The task is ${task.state.replace('_', ' ')}. An agent can be asked for a fix only while its pull request is open, or when it is stuck on a fix.` };
    if (task.state === 'pr_open' && (!task.prNumber || !task.branch)) return { status: 409, reason: 'The task has no pull request.' };
    const p = this.d.cfg.projects.find((x) => x.id === task.project);
    if (!p) return { status: 409, reason: `Project ${task.project} is no longer configured.` };
    if (!p.pipeline) return { status: 409, reason: `The pipeline is turned off for ${p.id}.` };
    return null;
  }

  /** How many more rounds a retry of this stuck task allows, when it is stuck because they ran out; else null. */
  private async moreRounds(task: Task): Promise<number | null> {
    if (task.state !== 'stuck' || task.resumeState !== 'fixing') return null;
    const { settings } = await this.d.store.workflow(task.id);
    if (isCiFix(task)) return settings.ciFixRounds > 0 && (await this.ciState(task.id)).rounds >= settings.ciFixRounds ? settings.ciFixRounds : null;
    if (isConflictFix(task)) return settings.ciFixRounds > 0 && (await this.conflictState(task.id)).rounds >= settings.ciFixRounds ? settings.ciFixRounds : null;
    return task.fixRounds >= task.fixGrant ? retryRounds(settings.fixRounds) : null;
  }

  /** What the person may ask on this task now, for the dashboard's buttons. Who they are is checked when they ask. */
  async asksFor(task: Task): Promise<TaskAsks> {
    const waits = task.state === 'pr_open' || task.state === 'stuck';
    const hintable = task.state === 'stuck' && (task.resumeState === 'building' || task.resumeState === 'fixing');
    return {
      fix: this.fixBlocked(task)?.reason ?? null,
      dismiss: waits ? null : 'Findings can be set aside only while the task waits for you.',
      hint: hintable ? null : task.state === 'stuck' ? 'A hint reaches the agents that build and fix. This task stopped earlier, so retry it instead.' : 'Only a stuck task takes a hint.',
      ...(NOTABLE.includes(task.state) ? { note: null } : {}),
      accept: task.state !== 'stuck' ? 'Only a stuck task can be accepted as it is.' : task.source === 'pr' ? 'Masna did not open this pull request.'
        : task.prNumber || (await this.d.store.getCursor(lastReviewKey(task.id))) ? null : 'Nothing has been reviewed yet, so there is no pull request to ready.',
      moreRounds: await this.moreRounds(task),
    };
  }

  /**
   * A person hands the task's open pull request back to the fix agent: with findings they picked
   * (`keys`), or with a note in their own words. It is the same fix round as any other: the agent
   * works on the task's branch, the change is tested and reviewed again, and the same pull request
   * is updated. The round is the person's: it does not use up the workflow's own fix rounds, which
   * start again after it, as they do after review comments on the PR.
   */
  async askFix(taskId: number, actor: Actor, ask: { keys?: string[]; note?: string }): Promise<AskResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return refuse(404, 'No such task.');
    const blocked = this.fixBlocked(task);
    if (blocked) return { ok: false, ...blocked };
    const p = this.project(task);
    const wf = await this.d.store.workflow(task.id);
    if (!wf.settings.buildTasks) return refuse(409, 'This task runs under a workflow that does not build or fix code.');
    const policy = await this.policyFor(p);
    if ('error' in policy) return refuse(409, `Masna ${policy.error}.`);
    const check = checkApproval(policy, task.planFiles, actor);
    if (!check.ok) return refuse(403, check.need.length ? `Only ${check.need.join(' or ')} can send this task back: its plan needs their approval.` : 'Masna could not tell who is asking.');
    const note = (ask.note ?? '').trim().slice(0, MAX_NOTE);
    const keys = [...new Set(ask.keys ?? [])];
    if (!note && !keys.length) return refuse(400, 'Pick a finding, or write what should change.');
    const all = await this.d.store.allFindings(task);
    const picked = keys.map((k) => all.find((f) => findingKey(f) === k));
    if (picked.some((f) => !f)) return refuse(409, 'The findings changed since you opened the page. Reload and pick again.');
    const pr = task.prNumber;
    const stuck = task.state === 'stuck';
    // Asked of GitHub now, so a pull request merged or closed a moment ago is never pushed to.
    if (pr && this.d.prState) {
      let state: 'open' | 'merged' | 'closed';
      try {
        state = await this.d.prState(p, pr);
      } catch (e) {
        return refuse(502, `Masna could not read PR #${pr} from GitHub: ${(e as Error).message.slice(0, 200)}`);
      }
      if (state !== 'open') return refuse(409, `PR #${pr} is already ${state}.`);
    }
    if (!(await this.d.sandbox.available())) return refuse(409, 'Docker is not running, and the agents work in it. Start Docker, then ask again.');
    const who = stepSetup(p, wf.settings, 'fix');
    const env = this.d.env ?? process.env;
    if (!env[who.credentialEnv] && !(who.kind === 'opencode' && who.model !== null && isFreeOpenCodeModel(who.model))) {
      return refuse(409, `${who.credentialEnv} is not set, so the fix agent (${AGENT_NAME[who.kind]}) cannot sign in.`);
    }
    if (!(await this.tokenOrNull(p, 'push'))) return refuse(409, `Masna has no GitHub access that can push to ${p.repo}.`);
    if (!fs.existsSync(this.dirs(p, task).repo)) return refuse(409, "The task's working copy is no longer on this computer, so the agent has nothing to work on.");
    const findings = note ? [noteFinding(note, check.who)] : picked.map((f) => ({ ...f!, askedBy: check.who }));
    const round = task.fixRounds + 1;
    // On a stuck task it is one round and no more; from an open pull request the workflow's rounds start again.
    // A fix asked for now is a fix: a step that was being prepared waits for its turn again.
    await this.d.store.setCursor(stepRunKey(task.id), '');
    const t = await this.d.store.transition(task.id, [task.state], 'fixing', { findings, attempts: 0, fixGrant: stuck ? round : round + wf.settings.fixRounds, stuckReason: null, resumeState: null }, {
      type: note ? 'task.sent_back' : 'task.fix_requested',
      payload: { by: check.who, pr, round, ...(note ? { note } : { findings: picked.map((f) => briefFinding(f!)) }) },
    });
    if (!t) return refuse(409, 'The task changed while you asked. Reload and try again.');
    const taken = new Set(findings.map(findingKey));
    await this.d.store.setCursor(restingKey(task.id), JSON.stringify(all.filter((f) => !taken.has(findingKey(f))).map(({ askedBy, ...f }) => f)));
    if (note) await this.d.store.setCursor(notesKey(task.id), JSON.stringify(addNote(await this.personNotes(task.id), { by: check.who, at: t.updatedAt, text: note, kind: 'note' })));
    // What the person wanted changed is worth remembering, like a comment on the PR.
    await this.signal(task.id, note ? 'comment' : 'review', note ? [{ text: note, yours: true }] : picked.map((f) => ({ text: `${f!.file ? `${f!.file}: ` : ''}${f!.message}`, ...this.authorOf(p, f!.author) })));
    await this.moved(p, t);
    return { ok: true, task: t };
  }

  /**
   * "Not a problem" on a finding, and "Bring back": kept beside the task and in the ledger. Nothing is
   * written to GitHub and the gate is not told; the reviewers are, so they do not raise it again.
   */
  async dismissFinding(taskId: number, by: string, key: string, on: boolean): Promise<AskResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return refuse(404, 'No such task.');
    const list = await this.dismissed(task.id);
    const had = list.find((d) => d.key === key);
    if (!on) {
      if (!had) return refuse(409, 'That finding is not set aside.');
      await this.d.store.setCursor(dismissedKey(task.id), JSON.stringify(list.filter((d) => d.key !== key)));
      await this.d.store.ledger.recordEvent(task.project, 'task.finding_restored', { task: task.id, by, finding: { key, ...(had.file ? { file: had.file } : {}), message: had.message.slice(0, 300) } });
      return { ok: true, task };
    }
    if (task.state !== 'pr_open' && task.state !== 'stuck') return refuse(409, 'Findings can be set aside only while the task waits for you.');
    const f = (await this.d.store.allFindings(task)).find((x) => findingKey(x) === key);
    if (!f) return refuse(409, 'The findings changed since you opened the page. Reload and try again.');
    if (had) return { ok: true, task };
    const entry: Dismissed = { key, by, at: new Date().toISOString(), ...(f.file ? { file: f.file } : {}), message: f.message.slice(0, 1000) };
    await this.d.store.setCursor(dismissedKey(task.id), JSON.stringify([...list, entry].slice(-100)));
    await this.d.store.ledger.recordEvent(task.project, 'task.finding_dismissed', { task: task.id, by, finding: briefFinding(f) });
    return { ok: true, task: (f.severity === 'blocking' && (await this.readyIfSettled(task))) || task };
  }

  /** A stuck task whose last blocking finding was just dismissed goes on to its pull request. */
  private async readyIfSettled(task: Task): Promise<Task | null> {
    if (task.state !== 'stuck' || task.resumeState !== 'fixing' || task.source === 'pr' || isCiFix(task) || isConflictFix(task)) return null;
    if ((await this.standing(task.id, await this.d.store.allFindings(task))).some((f) => f.severity === 'blocking')) return null;
    await this.d.store.setCursor(settledKey(task.id), '1');
    const t = await this.d.store.transition(task.id, ['stuck'], 'reviewing', { stuckReason: null, resumeState: null, attempts: 0 }, { type: 'task.findings_settled' });
    return t && this.moved(this.project(t), t);
  }

  /**
   * "Give the agents a hint" on a stuck task: the person's words reach the agent that picks the task
   * up again (and every one after it), and the task is retried as Retry does.
   */
  async hint(taskId: number, actor: Actor, text: string, rounds = 1): Promise<AskResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return refuse(404, 'No such task.');
    if (task.state !== 'stuck') return refuse(409, `The task is ${task.state.replace('_', ' ')}. Only a stuck task takes a hint.`);
    if (task.resumeState !== 'building' && task.resumeState !== 'fixing') return refuse(409, 'A hint reaches the agents that build and fix. This task stopped earlier, so retry it instead.');
    const note = text.trim().slice(0, MAX_NOTE);
    if (!note) return refuse(400, 'Write the hint first.');
    const p = this.project(task);
    const policy = await this.policyFor(p);
    if ('error' in policy) return refuse(409, `Masna ${policy.error}.`);
    const check = checkApproval(policy, task.planFiles, actor);
    if (!check.ok) return refuse(403, check.need.length ? `Only ${check.need.join(' or ')} can steer this task: its plan needs their approval.` : 'Masna could not tell who is asking.');
    await this.d.store.setCursor(notesKey(task.id), JSON.stringify(addNote(await this.personNotes(task.id), { by: check.who, at: new Date().toISOString(), text: note, kind: 'hint' })));
    await this.d.store.ledger.recordEvent(p.id, 'task.hint', { task: task.id, by: check.who, note, resume: task.resumeState });
    await this.signal(task.id, 'comment', [{ text: note, yours: true }]);
    const t = await this.retry(task.id, check.who, Math.min(MAX_HINT_ROUNDS, Math.max(1, Math.floor(rounds) || 1)));
    return t ? { ok: true, task: t } : refuse(409, 'The task changed while you wrote. Reload and try again.');
  }

  /**
   * A note to the agent writing now, or `stop` to interrupt it and redirect it. It is kept like a
   * hint, so later agents and the reviewers have it too.
   */
  async note(taskId: number, actor: Actor, text: string, stop = false): Promise<NoteResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return refuse(404, 'No such task.');
    if (!NOTABLE.includes(task.state)) return refuse(409, `The task is ${task.state.replace('_', ' ')}. A note goes to a task that is being planned, built or fixed.`);
    const note = text.trim().slice(0, MAX_NOTE);
    if (!note) return refuse(400, 'Write the note first.');
    const p = this.project(task);
    const policy = await this.policyFor(p);
    if ('error' in policy) return refuse(500, policy.error);
    const check = checkApproval(policy, task.planFiles, actor);
    if (!check.ok) return refuse(403, check.need.length ? `Only ${check.need.join(' or ')} can steer this task: its plan needs their approval.` : 'Masna could not tell who is asking.');
    const working = (await this.d.store.runs(task.id)).some((r) => !r.endedAt && r.runner === 'claude-code' && TAKES_NOTES.includes(r.role as AgentRole));
    const sent: PersonNote = { by: check.who, at: new Date().toISOString(), text: note, kind: 'note', live: true, ...(stop ? { stop } : {}) };
    await (this.saving = this.saving.catch(() => {}).then(async () => this.d.store.setCursor(notesKey(task.id), JSON.stringify(addNote(await this.personNotes(task.id), sent)))));
    await this.d.store.ledger.recordEvent(p.id, 'task.note', { task: task.id, by: check.who, note, stop });
    await this.signal(task.id, 'comment', [{ text: note, yours: true }]);
    // An agent in this process says whether it took it; one run elsewhere is known only by its run.
    const taken = await this.listening.get(task.id)?.(noteKey(sent));
    return { ok: true, task, heard: (taken ?? working) ? 'now' : 'next' };
  }

  /**
   * Drops what has been built and puts the plan back up for approval, so it can be approved again or
   * sent back with notes. Only before there is a pull request.
   */
  async backToPlan(taskId: number, by: string): Promise<AskResult> {
    const task = await this.d.store.get(taskId);
    if (!task) return refuse(404, 'No such task.');
    if (task.source === 'pr' || task.prNumber) return refuse(409, 'This task has a pull request. Ask for changes on it, or cancel the task.');
    if (!task.plan || !['approved', 'building', 'test_review', 'reviewing', 'fixing', 'stuck'].includes(task.state)) return refuse(409, 'There is nothing built to drop.');
    const t = await this.d.store.transition(taskId, [task.state], 'plan_review', { approvedBy: null, approvedVia: null, attempts: 0, fixRounds: 0, findings: [], stuckReason: null, resumeState: null }, {
      type: 'task.back_to_plan', payload: { by, from: task.state },
    });
    if (!t) return refuse(409, 'The task changed. Reload and try again.');
    await this.d.store.setCursor(droppedKey(taskId), `${Date.now()}-${Math.random()}`);
    this.stopAgents(taskId);
    await setHold(this.d.store, taskId, null);
    // Findings left unpicked in a fix you asked for belong to the dropped build.
    await this.d.store.setCursor(restingKey(taskId), '');
    await this.d.store.setCursor(freshBuildKey(taskId), '1');
    await this.d.store.setCursor(ranKey(taskId), '');
    await this.d.store.setCursor(settledKey(taskId), '');
    await this.d.store.setCursor(lastReviewKey(taskId), '');
    await this.setTestState(taskId, emptyTestState());
    const p = this.project(t);
    for (const stage of ['plan', 'tests', 'build', 'fix', 'review'] as const) await this.forgetSession(p, t, stage);
    await this.moved(p, t, { plan: true });
    return { ok: true, task: t };
  }

  async cancel(taskId: number, by = 'dashboard', opts: { keepStatus?: boolean } = {}): Promise<Task | null> {
    const task = await this.d.store.get(taskId);
    if (!task) return null;
    const t = await cancelTask(this.d.store, task, by, opts);
    if (t) this.stopAgents(taskId);
    if (t) await setHold(this.d.store, taskId, null);
    const p = this.d.cfg.projects.find((x) => x.id === task.project);
    if (t && p) {
      await this.tellLinear(p, t);
      this.dropSessions(p, t.id);
      await this.dropShots(p, t);
    }
    return t;
  }

  /**
   * Review only: a PR a person wrote gets the agent review (tests, reviewer, challenger under debate)
   * as one comment on the PR, kept up to date as new commits come in. Nothing is pushed. Called when
   * the gate judges a PR; does nothing for the factory's own PRs or a head already reviewed.
   */
  async reviewOwnPr(p: ProjectConfig, pr: { number: number; headSha: string; title: string; url?: string; isDraft?: boolean }): Promise<Task | null> {
    const wf = workflowOf(p);
    if (!p.pipeline || !wf.settings.reviewOwnPrs || wf.settings.review === 'off' || pr.isDraft) return null;
    const tasks = (await this.d.store.list(p.id)).filter((t) => t.prNumber === pr.number);
    if (tasks.some((t) => t.source !== 'pr')) return null; // the factory's own PR is reviewed in its task
    if ((await this.d.store.getCursor(`own_review_head:${p.id}#${pr.number}`)) === pr.headSha) return null;
    const open = tasks.find((t) => !['done', 'cancelled'].includes(t.state));
    if (open) {
      // A review running now looks at the head again when it ends; a finished one starts over.
      if (open.state !== 'pr_open' && open.state !== 'stuck') return null;
      const t = await this.d.store.transition(open.id, ['pr_open', 'stuck'], 'reviewing', { attempts: 0, stuckReason: null, resumeState: null }, {
        type: 'task.reviewing', payload: { pr: pr.number, head: pr.headSha },
      });
      return this.moved(p, t);
    }
    const created = await this.d.store.create({ project: p.id, source: 'pr', title: `Review PR #${pr.number}: ${pr.title}`.slice(0, 200), body: '', workflow: wf });
    const t = await this.d.store.update(created.id, { prNumber: pr.number, prUrl: pr.url ?? null }, { type: 'task.pr_review_requested', payload: { pr: pr.number, head: pr.headSha } });
    return this.moved(p, t);
  }

  /** The review step of a Review only task: check out the PR, run the tests and the reviewers, comment. */
  private async reviewPr(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    const { policy } = await this.d.loadPolicy(p);
    const defaultBranch = await this.baseFor(p, task);
    const { repo } = this.dirs(p, task);
    const read = (await this.tokenOrNull(p, 'read')) ?? undefined;
    fs.mkdirSync(path.dirname(repo), { recursive: true });
    await this.d.workspace.clone({ apiUrl: p.apiUrl, repo: p.repo, branch: defaultBranch, token: read, dir: repo });
    const { head, base } = await this.d.workspace.fetchPr({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, pr: task.prNumber!, token: read });
    const whole = await this.d.workspace.diff(repo, base);
    const wf = await this.d.store.workflow(task.id);
    const size = changedLines(whole.patch);
    const tooBig = wf.settings.maxReviewLines !== null && size > wf.settings.maxReviewLines;
    if (policy.pipeline.installCommand && !tooBig) {
      const r = await this.command(p, task, 'install', policy.pipeline.installCommand, policy.pipeline);
      if (!r.ok) throw new StepError(`install command failed: ${r.output.slice(-300)}`);
    }
    const cmd = policy.pipeline.testCommand ?? null;
    const tests = cmd && !tooBig ? await this.command(p, task, 'test', cmd, policy.pipeline) : { ok: true, output: cmd ? 'Not run: the PR is over the line limit.' : 'No test_command in the policy.', code: 0 };
    if (!cmd) await this.skippedTests(task, 'no test command');
    else if (tooBig) await this.skippedTests(task, 'the PR is over the line limit');
    const round = await this.roundsSoFar(p, task, repo);
    let review: Review;
    if (tooBig) {
      review = { summary: `Not reviewed: ${size} changed lines is over this workflow's limit of ${wf.settings.maxReviewLines}.`, findings: [], checklist: null };
    } else {
      await this.d.workspace.reset(repo);
      const output = await this.withoutAgentConfig(p, task, () => this.agent(p, task, 'review', reviewPrompt(task, whole.patch, tests, [], [], undefined, '', round.past), true));
      await this.d.workspace.reset(repo);
      try {
        review = parseReview(output);
      } catch (e) {
        if (e instanceof HeldError) throw e;
        throw new StepError(`the review agent's answer had ${(e as Error).message}`);
      }
      review = await this.specialists(p, task, policy, whole, whole.patch, tests, review, round.ran);
      if (wf.settings.review === 'debate') review = await this.challenge(p, task, wf.settings.challenger, review, whole.patch, tests);
    }
    review = await this.withEarlier(task.id, round, review, !tooBig);
    const findings = [...review.findings];
    if (!tests.ok) findings.unshift({ severity: 'blocking', priority: 5, message: `Tests failed:\n${tests.output.slice(-1500)}` });
    const classified = classifyFindings(findings, wf.settings.blockAt);
    const blocking = classified.filter((f) => f.severity === 'blocking').length;
    if ((await this.d.store.get(task.id))?.state !== 'reviewing') return;
    const token = await this.tokenOrStuck(p, 'push');
    await this.logRound(task.id, round, review, classified, { reviewed: !tooBig, partial: tooBig });
    const body = [
      '## Masna review',
      '',
      `Commit \`${head.slice(0, 7)}\`, ${PRESET_INFO[wf.preset].name} workflow. ${blocking ? `**${blocking} finding${blocking === 1 ? '' : 's'} at P${wf.settings.blockAt} or above.**` : 'Nothing at or above the blocking line.'}`,
      '',
      review.summary || '(no summary)',
      ...(classified.length ? ['', ...findingsTable(classified)] : []),
      '',
      `<sub>Updated on each new commit. Tests: ${testsWord(cmd, tooBig, tests)}.</sub>`,
    ].join('\n');
    await this.d.writerFor(p, token).upsertComment(task.prNumber!, OWN_REVIEW_MARKER, body);
    await this.d.store.setCursor(`own_review_head:${p.id}#${task.prNumber}`, head);
    const t = await this.d.store.transition(task.id, ['reviewing'], 'pr_open', { findings: classified, attempts: 0 }, {
      type: 'task.pr_reviewed', payload: { pr: task.prNumber, head, blocking, findings: classified.length, too_big: tooBig ? size : undefined },
    });
    await this.moved(p, t);
  }

  /**
   * Under a workflow with fix_pr_comments, new review comments on the factory's open PR from people
   * who can write to the repository send the task back to fixing; the fix then goes through review and
   * the PR is updated. Comments are taken once the newest is FEEDBACK_QUIET_MS old.
   */
  async pickUpFeedback(p: ProjectConfig, task: Task, now = Date.now()): Promise<Task | null> {
    if (!this.d.prFeedback || task.state !== 'pr_open' || !task.prNumber || task.source === 'pr') return null;
    const wf = await this.d.store.workflow(task.id);
    if (!wf.settings.fixPrComments || !wf.settings.buildTasks || wf.settings.review === 'off') return null;
    const token = await this.tokenOrNull(p, 'read');
    if (!token) return null;
    let comments: PrComment[];
    let others: PrComment[] = [];
    try {
      comments = await this.d.prFeedback(p, task.prNumber, token, (c) => (others = c));
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.num}: could not read review comments on PR #${task.prNumber}: ${(e as Error).message}`);
      return null;
    }
    await this.noteSkipped(p, task, others);
    const seenKey = `pr_feedback_seen:${task.id}`;
    const seen = new Set<string>(JSON.parse((await this.d.store.getCursor(seenKey)) || '[]'));
    const all = comments.filter((c) => !seen.has(c.id) && c.body.trim()).sort((a, b) => (a.at < b.at ? -1 : 1));
    if (!all.length) return null;
    if (now - Math.max(...all.map((c) => Date.parse(c.at) || 0)) < FEEDBACK_QUIET_MS) return null;
    // "LGTM", "thanks!" and the like ask for nothing: seen, but no fix round and no reply.
    const fresh = all.filter((c) => !isAcknowledgement(c.body));
    if (!fresh.length) {
      await this.d.store.setCursor(seenKey, JSON.stringify([...seen, ...all.map((c) => c.id)]));
      return null;
    }
    const findings = fresh.map(commentFinding);
    const authors = [...new Set(fresh.map((c) => c.author))];
    const t = await this.d.store.transition(task.id, ['pr_open'], 'fixing', { findings, attempts: 0, fixGrant: task.fixRounds + 1 + wf.settings.fixRounds }, {
      type: 'task.pr_comments',
      payload: { pr: task.prNumber, comments: fresh.length, authors },
    });
    if (!t) return null;
    await this.d.store.setCursor(seenKey, JSON.stringify([...seen, ...all.map((c) => c.id)]));
    await this.signal(task.id, 'comment', fresh.map((c) => ({ text: `${c.file ? `on ${c.file}: ` : ''}${c.body}`, ...this.authorOf(p, c.author) })));
    const short = fresh.map((c) => ({ ...c, body: c.body.trim().split('\n')[0].slice(0, 200) }));
    const doneKey = `pr_feedback_addressed:${task.id}`;
    const done: PrComment[] = JSON.parse((await this.d.store.getCursor(doneKey)) || '[]');
    await this.d.store.setCursor(doneKey, JSON.stringify([...done, ...short]));
    // Replied to again, with the commit, once the fix is pushed (openPr).
    const pendingKey = `pr_feedback_pending:${task.id}`;
    const pending: PrComment[] = JSON.parse((await this.d.store.getCursor(pendingKey)) || '[]');
    await this.d.store.setCursor(pendingKey, JSON.stringify([...pending.filter((c) => !fresh.some((f) => f.id === c.id)), ...short]));
    await this.replyToComments(p, task.prNumber, fresh, (group, thread) => pickedUpReply(group, thread));
    return this.moved(p, t);
  }

  /**
   * Says on the task that a comment was left alone because it is not yours, so a comment posted from
   * another account does not just vanish. Once per comment; a thank-you asks for nothing and is not told.
   */
  private async noteSkipped(p: ProjectConfig, task: Task, others: PrComment[]): Promise<void> {
    const key = `pr_feedback_skipped:${task.id}`;
    const told = new Set<string>(JSON.parse((await this.d.store.getCursor(key)) || '[]'));
    const fresh = others.filter((c) => !told.has(c.id) && c.body.trim() && !isAcknowledgement(c.body));
    if (!fresh.length) return;
    await this.d.store.setCursor(key, JSON.stringify([...told, ...fresh.map((c) => c.id)]));
    await this.d.store.ledger.recordEvent(p.id, 'task.comment_skipped', {
      task: task.id, pr: task.prNumber, authors: [...new Set(fresh.map((c) => c.author))], you: yourLogin(this.d.cfg, p),
    });
  }

  /**
   * Replies to people's PR comments: in the thread of each inline comment, and in one conversation
   * comment for reviews and conversation comments (they have no thread). Never fails the task.
   */
  private async replyToComments(p: ProjectConfig, pr: number, comments: PrComment[], body: (group: PrComment[], thread: boolean) => string): Promise<void> {
    if (!comments.length) return;
    try {
      const token = await this.tokenOrNull(p, 'push');
      if (!token) return;
      const writer = this.d.writerFor(p, token);
      const loose: PrComment[] = [];
      for (const c of comments) {
        const id = threadId(c);
        if (id === null) loose.push(c);
        else await writer.replyToReviewComment(pr, id, body([c], true));
      }
      if (loose.length) await writer.postComment(pr, body(loose, false));
    } catch (e) {
      this.d.log(`[${p.id}] could not reply to comments on PR #${pr}: ${(e as Error).message}`);
    }
  }

  /** After a push: tells each comment that was being worked on what changed, with the commit. */
  private async replyFixPushed(p: ProjectConfig, task: Task, pr: number, commit: string, files: string[], draft: boolean): Promise<void> {
    const pendingKey = `pr_feedback_pending:${task.id}`;
    const pending: PrComment[] = JSON.parse((await this.d.store.getCursor(pendingKey)) || '[]');
    if (!pending.length) return;
    const notesKey = `pr_feedback_notes:${task.id}`;
    const notes: Record<string, string> = JSON.parse((await this.d.store.getCursor(notesKey)) || '{}');
    await this.d.store.setCursor(pendingKey, '[]');
    await this.d.store.setCursor(notesKey, '{}');
    const link = commitUrl(p.apiUrl, p.repo, commit);
    await this.replyToComments(p, pr, pending, (group, thread) =>
      doneReply({ outcomes: group.map((c) => ({ comment: c, note: notes[c.id] })), commit, commitLink: link, files, draft, thread }));
    // A pushed fix resolves the inline comments' threads (you can reopen one); with no code change they stay open for you.
    const threads = files.length ? pending.map(threadId).filter((id): id is number => id !== null) : [];
    if (!threads.length) return;
    try {
      const token = await this.tokenOrNull(p, 'push');
      if (token) await this.d.writerFor(p, token).resolveReviewThreads(pr, threads);
    } catch (e) {
      this.d.log(`[${p.id}] could not resolve comment threads on PR #${pr}: ${(e as Error).message}`);
    }
  }

  // --- the CI fix loop ----------------------------------------------------------

  private async ciState(taskId: number): Promise<CiFixState> {
    return JSON.parse((await this.d.store.getCursor(`ci_fix:${taskId}`)) || '{"rounds":0}');
  }

  private async setCiState(taskId: number, st: CiFixState): Promise<void> {
    await this.d.store.setCursor(`ci_fix:${taskId}`, JSON.stringify(st));
  }

  /**
   * CI finished on a PR's head (the gate calls this each time it judges). On the factory's open PR,
   * failing CI sends its task back to fixing with the failed checks and their logs, up to the workflow's
   * ci_fix_rounds; after that the PR is handed to a person (stuck, with Retry). With fix_own_pr_ci, a PR
   * you opened yourself, on a branch of the repository, gets the same (the fix goes onto your branch);
   * nobody else's PR ever does. Passing: the count starts over, and a PR the loop handed over is open again.
   */
  async onCi(p: ProjectConfig, pr: { number: number; headSha: string; author?: string; headRef?: string; headRepo?: string; title?: string; url?: string }, ci: ChecksState): Promise<Task | null> {
    if (!p.pipeline) return null;
    const tasks = (await this.d.store.list(p.id)).filter((t) => t.prNumber === pr.number);
    let task: Task | undefined = tasks.find((t) => t.source !== 'pr' && (t.state === 'pr_open' || t.state === 'stuck'));
    const yours = !task && this.isYourPr(p, pr);
    if (yours) {
      task = tasks.find((t) => t.source === 'pr' && !['done', 'cancelled'].includes(t.state));
      if (task && task.state !== 'pr_open' && task.state !== 'stuck') return null; // its review or fix is running
    }
    const st: CiFixState = task ? await this.ciState(task.id) : { rounds: 0 };
    if (ci === 'success') {
      if (!task || (!st.rounds && !st.stuck)) return null;
      await this.setCiState(task.id, { rounds: 0, head: pr.headSha });
      if (task.state !== 'stuck' || !st.stuck) return null;
      // Someone fixed it by hand: the PR is the task's again, and nothing is left to fix.
      const t = await this.d.store.transition(task.id, ['stuck'], 'pr_open', { stuckReason: null, resumeState: null, findings: st.review ?? [], attempts: 0 }, {
        type: 'task.ci_green', payload: { pr: pr.number, head: pr.headSha },
      });
      return this.moved(p, t);
    }
    if (ci !== 'failure' || (!task && !yours) || (task && task.state !== 'pr_open') || st.head === pr.headSha) return null;
    // Your PR follows the project's workflow as it is now; a factory task keeps the one it started with.
    const settings = yours ? workflowOf(p).settings : (await this.d.store.workflow(task!.id)).settings;
    const limit = (yours ? settings.fixOwnPrCi : settings.buildTasks) ? settings.ciFixRounds : 0;
    if (!limit || !this.d.ciFailures) return null;
    let checks: FailingCheck[];
    try {
      checks = await this.d.ciFailures(p, pr.headSha);
    } catch (e) {
      this.d.log(`[${p.id}] PR #${pr.number}: could not read why CI failed: ${(e as Error).message}`);
      return null;
    }
    if (!checks.length) return null; // nothing a fix agent could read (statuses only, or CI is being re-run)
    if (!task) {
      // Your PR's first CI fix: a task of its own, on your branch.
      const created = await this.d.store.create({ project: p.id, source: 'pr', title: `Fix CI on PR #${pr.number}: ${pr.title ?? ''}`.slice(0, 200), body: '', workflow: workflowOf(p) });
      task = (await this.d.store.update(created.id, { prNumber: pr.number, prUrl: pr.url ?? null, branch: pr.headRef! }, { type: 'task.pr_ci_fix_requested', payload: { pr: pr.number, head: pr.headSha, branch: pr.headRef } }))!;
    } else if (yours && task.branch !== pr.headRef) {
      task = (await this.d.store.update(task.id, { branch: pr.headRef! }))!;
    }
    const findings = checks.map(ciFinding);
    const names = checks.map((c) => `\`${c.name}\``).join(', ');
    const review = isCiFix(task) ? st.review : task.findings;
    if (st.rounds >= limit) {
      await this.setCiState(task.id, { ...st, head: pr.headSha, stuck: true, review });
      const reason = `CI still fails (${names}) after ${plural(st.rounds, 'fix round')}, so the PR is yours now. Fix it by hand, or press Retry for ${plural(limit, 'more round')}.`;
      await this.ciComment(p, task, `CI still fails (${names}) after ${plural(st.rounds, 'fix round')}. **Over to you:** fix it on the branch, or press Retry on the task for ${plural(limit, 'more round')}.`, checks);
      const t = await this.d.store.transition(task.id, ['pr_open'], 'stuck', { findings, stuckReason: reason, resumeState: 'fixing', attempts: 0 }, {
        type: 'task.stuck', payload: { reason: 'ci fix limit', pr: pr.number, checks: checks.map((c) => c.name) },
      });
      return this.moved(p, t);
    }
    await this.setCiState(task.id, { ...st, head: pr.headSha, review });
    const t = await this.d.store.transition(task.id, ['pr_open', 'new'], 'fixing', { findings, attempts: 0 }, {
      type: 'task.ci_failed', payload: { pr: pr.number, head: pr.headSha, checks: checks.map((c) => c.name), round: st.rounds + 1, of: limit, yours },
    });
    return this.moved(p, t);
  }

  /** A PR you opened yourself, on a branch of this repository (a fork's branch is never pushed to). */
  private isYourPr(p: ProjectConfig, pr: { author?: string; headRef?: string; headRepo?: string }): boolean {
    const me = yourLogin(this.d.cfg, p);
    if (!me || !pr.author || pr.author.toLowerCase() !== me.toLowerCase()) return false;
    return Boolean(pr.headRef && pr.headRepo && pr.headRepo.toLowerCase() === p.repo.toLowerCase());
  }

  /**
   * One CI fix round: start from the branch as it is on GitHub, let the fix agent make CI pass, and push
   * the fix to the PR's branch (the factory's, or yours under fix_own_pr_ci). No review round: CI running again is the check. A fix that changes
   * nothing, says it cannot be fixed in the code, or touches CI configuration or the policy is not pushed.
   */
  private async fixCi(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    if (!task.branch || !task.prNumber) throw new StuckError('the task has no pull request branch to fix');
    const token = await this.tokenOrStuck(p, 'push');
    const defaultBranch = await this.baseFor(p, task);
    const { repo } = this.dirs(p, task);
    if (!fs.existsSync(repo)) {
      fs.mkdirSync(path.dirname(repo), { recursive: true });
      await this.d.workspace.clone({ apiUrl: p.apiUrl, repo: p.repo, branch: defaultBranch, token, dir: repo });
    }
    const remote = await this.d.workspace.fetchBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: task.branch, token });
    if (!remote) throw new StuckError(`the branch ${task.branch} is no longer on ${p.repo}`);
    await this.d.workspace.resetTo(repo, remote);
    await this.relock(p, task);
    const names = [...new Set(task.findings.map((f) => `\`${f.ci}\``))].join(', ');
    const prompt = ciFixPrompt(task, task.findings, await this.asks(task, 'writer'));
    const output = await this.agent(p, task, 'fix', prompt, false, undefined, 'ci_fix', undefined, '', { stage: 'fix', followUp: prompt });
    const summary = output.replace(/```json[\s\S]*$/, '').trim().slice(0, 1200);
    const notFixable = output.split('\n').map((l) => l.trim()).find((l) => l.startsWith(CI_NOT_FIXABLE));
    const diff = await this.d.workspace.diff(repo);
    const guarded = diff.files.filter((f) => f.startsWith('.github/') || f === p.policyPath || f === RULES_FILE);
    // Nothing reviews a CI fix, so the guard on existing tests is checked here.
    const weakened = (await this.d.store.workflow(task.id)).settings.guardTests ? lock.weakenedTests(diff.patch, (await this.planTests(task.id)).changes) : [];
    const why = notFixable
      ? `the fix agent says it cannot be fixed in the code: ${notFixable.slice(CI_NOT_FIXABLE.length).trim() || 'no reason given'}`
      : !diff.files.length
        ? 'the fix agent found nothing to change'
        : guarded.length
          ? `the fix changed ${guarded.join(', ')}, which Masna never changes on its own`
          : weakened.length
            ? `the fix weakened tests that were already there (${[...new Set(weakened.map((w) => w.file))].join(', ')})`
            : null;
    if (why) {
      await this.d.workspace.resetTo(repo, remote);
      return this.ciHandOff(p, task, `CI fails (${names}) and ${why}.`, summary);
    }
    const author = await this.access(p).author().catch(() => undefined);
    await this.d.workspace.commitAll(repo, `Fix CI: ${names.replaceAll('`', '')}\n\nMasna task ${task.linearKey ?? `#${task.num}`}.`, author);
    if (task.source === 'pr') {
      // Your PR: onto your own branch, only if it still is where the fix started.
      await this.d.workspace.pushPrBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: task.branch, token, expect: remote, defaultBranch });
    } else {
      await this.d.workspace.push({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: task.branch, token, expect: remote });
    }
    const head = await this.d.workspace.head(repo);
    await this.signal(task.id, 'ci', [`${names}. The fix: ${summary || diff.files.join(', ')}`]);
    const st = await this.ciState(task.id);
    const limit = (await this.d.store.workflow(task.id)).settings.ciFixRounds;
    const rounds = st.rounds + 1;
    await this.setCiState(task.id, { ...st, rounds, stuck: false });
    const files = diff.files.slice(0, 8).map((f) => `\`${f}\``).join(', ') + (diff.files.length > 8 ? ` and ${diff.files.length - 8} more` : '');
    await this.ciComment(p, task, `CI fix round ${rounds} of ${Math.max(limit, rounds)}: ${names} failed. Pushed \`${head.slice(0, 7)}\`, changing ${files}. CI runs again on it.`, null, summary);
    const t = await this.d.store.transition(task.id, ['fixing'], 'pr_open', { findings: st.review ?? [], attempts: 0 }, {
      type: 'task.ci_fixed', payload: { pr: task.prNumber, round: rounds, head, files: diff.files },
    });
    await this.moved(p, t);
  }

  /** The CI fix loop stops: the PR waits for a person, who can fix it by hand or press Retry. */
  private async ciHandOff(p: ProjectConfig, task: Task, why: string, summary: string): Promise<void> {
    const st = await this.ciState(task.id);
    await this.setCiState(task.id, { ...st, stuck: true });
    await this.ciComment(p, task, `${why} **Over to you:** fix it on the branch, or press Retry on the task to let Masna try again.`, null, summary);
    const t = await this.d.store.transition(task.id, ['fixing'], 'stuck', { stuckReason: `${why} The PR is yours now; fix it by hand, or press Retry.`, resumeState: 'fixing', attempts: 0 }, {
      type: 'task.stuck', payload: { reason: 'ci not fixed', pr: task.prNumber },
    });
    await this.moved(p, t);
  }

  /** Keeps one comment on the PR saying what the CI fix loop did last. Trouble here never stops the loop. */
  private async ciComment(p: ProjectConfig, task: Task, lead: string, checks: FailingCheck[] | null, summary?: string): Promise<void> {
    if (!task.prNumber) return;
    const failed = (checks ?? []).map((c) => `- \`${c.name}\`${c.step ? `, step "${c.step}"` : ''}${c.error ? `: ${c.error}` : ''}${c.url ? ` ([log](${c.url}))` : ''}`);
    const body = ['## Masna: failing CI', '', lead, ...(failed.length ? ['', ...failed] : []), ...(summary ? ['', '<details><summary>What the fix agent said</summary>', '', summary, '', '</details>'] : [])].join('\n');
    try {
      const token = await this.tokenOrStuck(p, 'push');
      await this.d.writerFor(p, token).upsertComment(task.prNumber, CI_FIX_MARKER, body);
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.num}: could not comment on PR #${task.prNumber}: ${(e as Error).message}`);
    }
  }

  // --- merge conflicts with the default branch ----------------------------------

  private async conflictState(taskId: number): Promise<ConflictState> {
    return JSON.parse((await this.d.store.getCursor(`conflict_fix:${taskId}`)) || '{"rounds":0}');
  }

  private async setConflictState(taskId: number, st: ConflictState): Promise<void> {
    await this.d.store.setCursor(`conflict_fix:${taskId}`, JSON.stringify(st));
  }

  /**
   * The factory's open PR conflicts with the default branch (another PR landed on the same lines). GitHub
   * runs no CI on it and cannot merge it, so the task goes back to fixing: the default branch is merged in,
   * the fix agent resolves the conflicts, and the merged change gets tests, review and local CI again before
   * it is pushed. After the workflow's ci_fix_rounds tries the PR is handed to a person (stuck, with Retry).
   * Returns true when the task moved.
   */
  async checkConflict(p: ProjectConfig, task: Task): Promise<boolean> {
    if (!this.d.prMergeable || !task.prNumber || !task.branch || task.source === 'pr') return false;
    let mergeable: boolean | null;
    try {
      mergeable = await this.d.prMergeable(p, task.prNumber);
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.num}: could not read whether PR #${task.prNumber} conflicts: ${(e as Error).message}`);
      return false;
    }
    const st = await this.conflictState(task.id);
    if (mergeable !== false) {
      if (mergeable === true && st.rounds) await this.setConflictState(task.id, { rounds: 0 });
      return false;
    }
    const settings = (await this.d.store.workflow(task.id)).settings;
    const limit = settings.buildTasks ? settings.ciFixRounds : 0;
    const defaultBranch = await this.baseFor(p, task);
    const finding: Finding = { severity: 'blocking', priority: 5, conflict: true, message: `The PR conflicts with \`${defaultBranch}\`: merge \`${defaultBranch}\` in and resolve the conflicts.` };
    if (st.rounds >= limit) {
      const reason = limit
        ? `The PR still conflicts with ${defaultBranch} after ${st.rounds} ${st.rounds === 1 ? 'try' : 'tries'}, so it is yours now. Resolve it by hand, or press Retry for ${limit} more ${limit === 1 ? 'try' : 'tries'}.`
        : `The PR conflicts with ${defaultBranch}, and this workflow does not fix PRs. Resolve it by hand, or press Retry to let Masna try.`;
      await this.setConflictState(task.id, { ...st, stuck: true });
      await this.conflictComment(p, task, `This PR conflicts with \`${defaultBranch}\`. **Over to you:** resolve it on the branch, or press Retry on the task to let Masna try${limit ? ' again' : ''}.`);
      const t = await this.d.store.transition(task.id, ['pr_open'], 'stuck', { findings: [finding], stuckReason: reason, resumeState: 'fixing', attempts: 0 }, {
        type: 'task.stuck', payload: { reason: 'conflict', pr: task.prNumber },
      });
      await this.moved(p, t);
      return Boolean(t);
    }
    const t = await this.d.store.transition(task.id, ['pr_open'], 'fixing', { findings: [finding], attempts: 0 }, {
      type: 'task.conflict', payload: { pr: task.prNumber, round: st.rounds + 1, of: limit },
    });
    await this.moved(p, t);
    return Boolean(t);
  }

  /** One conflict round: merge the default branch into the PR's branch and let the fix agent resolve what conflicts. */
  private async resolveConflict(p: ProjectConfig, task: Task): Promise<void> {
    await this.requireDocker();
    if (!task.branch || !task.prNumber) throw new StuckError('the task has no pull request branch to update');
    const token = await this.tokenOrStuck(p, 'push');
    const defaultBranch = await this.baseFor(p, task);
    const { repo } = this.dirs(p, task);
    if (!fs.existsSync(repo)) {
      fs.mkdirSync(path.dirname(repo), { recursive: true });
      await this.d.workspace.clone({ apiUrl: p.apiUrl, repo: p.repo, branch: defaultBranch, token, dir: repo });
    }
    const remote = await this.d.workspace.fetchBranch({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: task.branch, token });
    if (!remote) throw new StuckError(`the branch ${task.branch} is no longer on ${p.repo}`);
    await this.d.workspace.resetTo(repo, remote);
    const merged = await this.d.workspace.mergeDefault({ apiUrl: p.apiUrl, repo: p.repo, dir: repo, branch: defaultBranch, token });
    let summary = '';
    const lockedTests = Object.keys((await this.testState(task.id)).files);
    const clash = merged.conflicts.filter((f) => lockedTests.includes(f));
    if (clash.length) {
      await this.d.workspace.resetTo(repo, remote);
      return this.conflictHandOff(p, task, defaultBranch, `The PR conflicts with ${defaultBranch} in locked tests (${clash.join(', ')}), which only you change.`, '');
    }
    // What the default branch changed in a locked test is the new locked version.
    await this.relock(p, task);
    if (merged.conflicts.length) {
      const before = await this.d.workspace.treeHash(repo);
      const prompt = conflictPrompt(task, merged.conflicts, defaultBranch, await this.asks(task, 'writer'));
      const output = await this.agent(p, task, 'fix', prompt, false, undefined, 'conflict', undefined, '', { stage: 'fix', followUp: prompt });
      summary = output.replace(/```json[\s\S]*$/, '').trim().slice(0, 1200);
      const left = withMarkers(repo, merged.conflicts);
      const touched = await this.d.workspace.changedSince(repo, before);
      const guarded = touched.filter((f) => f.startsWith('.github/') || f === p.policyPath || f === RULES_FILE);
      const why = left.length
        ? `the fix agent left conflict markers in ${left.join(', ')}`
        : guarded.length
          ? `resolving it changed ${guarded.join(', ')}, which Masna never changes on its own`
          : null;
      if (why) {
        await this.d.workspace.resetTo(repo, remote); // drops the half-done merge
        return this.conflictHandOff(p, task, defaultBranch, `The PR conflicts with ${defaultBranch} and ${why}.`, summary);
      }
    }
    const author = await this.access(p).author().catch(() => undefined);
    const files = merged.conflicts.map((f) => `- ${f}`).join('\n');
    if (!merged.upToDate) await this.d.workspace.commitAll(repo, `Merge ${defaultBranch} into ${task.branch}${files ? `\n\nResolved conflicts in:\n${files}` : ''}\n\nMasna task ${task.linearKey ?? `#${task.num}`}.`, author);
    // The proof and the review now measure the change against the default branch it was merged with.
    await this.d.store.setCursor(`proof_base:${task.id}`, merged.base);
    const st = await this.conflictState(task.id);
    const rounds = st.rounds + 1;
    await this.setConflictState(task.id, { rounds, stuck: false });
    const list = merged.conflicts.length ? merged.conflicts.map((f) => `\`${f}\``).join(', ') : null;
    await this.conflictComment(p, task, `Merged \`${defaultBranch}\` (\`${merged.base.slice(0, 7)}\`) into this branch${list ? ` and resolved conflicts in ${list}` : ''}. Tests, review and local CI run again before it is pushed.`, summary);
    // Through review again: the merged change is tested and reviewed, then pushed (no new PR).
    await this.moved(p, await this.d.store.transition(task.id, ['fixing'], 'reviewing', { findings: [], attempts: 0 }, {
      type: 'task.conflict_resolved', payload: { pr: task.prNumber, base: merged.base, files: merged.conflicts, round: rounds },
    }));
  }

  private async conflictHandOff(p: ProjectConfig, task: Task, defaultBranch: string, why: string, summary: string): Promise<void> {
    const st = await this.conflictState(task.id);
    await this.setConflictState(task.id, { ...st, stuck: true });
    await this.conflictComment(p, task, `${why} **Over to you:** merge \`${defaultBranch}\` and resolve it on the branch, or press Retry on the task to let Masna try again.`, summary);
    const t = await this.d.store.transition(task.id, ['fixing'], 'stuck', { stuckReason: `${why} The PR is yours now; resolve it by hand, or press Retry.`, resumeState: 'fixing', attempts: 0 }, {
      type: 'task.stuck', payload: { reason: 'conflict not resolved', pr: task.prNumber },
    });
    await this.moved(p, t);
  }

  /** Keeps one comment on the PR saying what the factory did about conflicts. Trouble here never stops it. */
  private async conflictComment(p: ProjectConfig, task: Task, lead: string, summary?: string): Promise<void> {
    if (!task.prNumber) return;
    const body = ['## Masna: merge conflict', '', lead, ...(summary ? ['', '<details><summary>What the fix agent said</summary>', '', summary, '', '</details>'] : [])].join('\n');
    try {
      const token = await this.tokenOrStuck(p, 'push');
      await this.d.writerFor(p, token).upsertComment(task.prNumber, CONFLICT_MARKER, body);
    } catch (e) {
      this.d.log(`[${p.id}] task ${task.num}: could not comment on PR #${task.prNumber}: ${(e as Error).message}`);
    }
  }

  /** Closes tasks whose PRs were merged or closed (outcomes come from the gate's outcome sync). */
  async reconcile(projectId: string, outcomes: Map<string, Outcome>): Promise<void> {
    const p = this.d.cfg.projects.find((x) => x.id === projectId);
    for (const t of (await this.d.store.list(projectId)).filter((x) => x.prNumber && (x.state === 'pr_open' || x.state === 'stuck'))) {
      let state = outcomes.get(`${projectId}#${t.prNumber}`)?.state;
      // Poll mode records outcomes only for judged, merged PRs: ask GitHub about the rest.
      if ((!state || state === 'open') && p && this.d.prState) {
        try {
          state = await this.d.prState(p, t.prNumber!);
        } catch (e) {
          this.d.log(`[${projectId}] task ${t.num}: could not read PR #${t.prNumber}: ${(e as Error).message}`);
        }
      }
      if (!state || state === 'open') {
        if (p && t.state === 'pr_open' && (await this.checkConflict(p, t))) continue;
        if (p && t.state === 'pr_open') await this.pickUpFeedback(p, t);
        continue;
      }
      await this.settle(p, t, state === 'merged' ? 'done' : 'cancelled');
    }
  }

  /** A PR just merged: its task is done now, not at the next poll. */
  async merged(projectId: string, pr: number): Promise<void> {
    const p = this.d.cfg.projects.find((x) => x.id === projectId);
    for (const t of (await this.d.store.list(projectId)).filter((x) => x.prNumber === pr && (x.state === 'pr_open' || x.state === 'stuck'))) await this.settle(p, t, 'done');
  }

  private async settle(p: ProjectConfig | undefined, t: Task, to: 'done' | 'cancelled'): Promise<void> {
    // A merged PR has no CI left to fix: what the reviewers said is what the task keeps.
    const findings = to === 'done' && t.findings.some((f) => f.ci) ? (isCiFix(t) ? ((await this.ciState(t.id)).review ?? []) : t.findings.filter((f) => !f.ci)) : null;
    const moved = await this.d.store.transition(t.id, ['pr_open', 'stuck'], to, findings ? { findings } : {}, { type: `task.${to}`, payload: { by: 'github', pr: t.prNumber } });
    if (moved && p) {
      await this.tellLinear(p, moved);
      this.dropSessions(p, t.id);
      await this.dropShots(p, t);
      // Only merged work teaches anything, and only when something happened on the way.
      if (to === 'done' && (await this.signals(t.id)).length && (await this.d.store.workflow(t.id)).settings.memory) await this.d.enqueueLearn?.(p.id, t.id);
    }
  }

  private async signals(taskId: number): Promise<Signal[]> {
    return JSON.parse((await this.d.store.getCursor(`memory_signals:${taskId}`)) || '[]');
  }

  private async signal(taskId: number, kind: Signal['kind'], texts: (string | { text: string; by?: string; yours?: boolean })[]): Promise<void> {
    const have = await this.signals(taskId);
    for (const t of texts) {
      const { text: raw, by, yours } = typeof t === 'string' ? { text: t, by: undefined, yours: undefined } : t;
      const text = raw.replace(/\s+/g, ' ').trim().slice(0, 600);
      if (text && !have.some((s) => s.text === text)) have.push({ kind, text, ...(by ? { by } : {}), ...(yours ? { yours } : {}) });
    }
    await this.d.store.setCursor(`memory_signals:${taskId}`, JSON.stringify(have.slice(-30)));
  }

  private learning = new Map<string, Promise<unknown>>();

  /** After a merge: a short, cheap agent run writes the lessons, and they go into the memory PR. One at a time per project. */
  async learn(taskId: number): Promise<void> {
    const task = await this.d.store.get(taskId);
    if (!task || task.state !== 'done') return;
    const p = this.project(task);
    const run = inTurn(this.learning, p.id, () => this.learnFrom(p, task));
    await run;
  }

  /** Whose words a signal is: yours, or the login of the person who wrote them. */
  private authorOf(p: ProjectConfig, author: string | undefined): { by?: string; yours?: boolean } {
    if (!author) return {};
    return author.toLowerCase() === this.d.yourLogin?.(p)?.toLowerCase() ? { yours: true } : { by: author };
  }

  private async memoryState(projectId: string): Promise<MemoryState> {
    return { ...emptyState(), ...JSON.parse((await this.d.store.getCursor(`memory:${projectId}`)) || '{}') };
  }

  private memoryWrites: Promise<unknown> = Promise.resolve();

  /** One read and write of a project's memory at a time, so a click and a learn run never overwrite each other. */
  private changeMemory<T>(projectId: string, change: (s: MemoryState) => { state?: MemoryState; result: T }): Promise<T> {
    const run = this.memoryWrites.catch(() => {}).then(async () => {
      const { state, result } = change(await this.memoryState(projectId));
      if (state) await this.d.store.setCursor(`memory:${projectId}`, JSON.stringify(state));
      return result;
    });
    this.memoryWrites = run;
    return run;
  }

  /** Your Undo, Keep, Add or Dismiss on one learned note. */
  memoryAct(projectId: string, change: string, action: MemoryAction): Promise<boolean> {
    return this.changeMemory(projectId, (s) => {
      const state = actOn(s, change, action);
      return { ...(state ? { state } : {}), result: Boolean(state) };
    });
  }

  private lessonOps(state: MemoryState, current: string, task: Task, signals: Signal[], output: string): { ops: MemoryOp[]; next: number } | null {
    const lessons = parseLessons(output);
    if (!lessons) return null;
    const source = (from: number) => {
      const s = signals[from - 1];
      if (!s) return null;
      const where = s.kind === 'comment' && task.prNumber ? `PR ${task.prNumber}` : `task ${task.num}`;
      return `${{ plan: 'your plan note', comment: 'comment', review: 'review finding', ci: 'CI failure' }[s.kind]}, ${where}`;
    };
    return toOps(state, current, lessons, source);
  }

  /** Without a pull request: the lessons go into Masna's storage and apply at once, or wait for your yes. */
  private async learnHere(p: ProjectConfig, task: Task): Promise<void> {
    const signals = await this.signals(task.id);
    if (!signals.length) return;
    const repo = (await this.d.loadMemory?.(p)) ?? null;
    const before = await this.memoryState(p.id);
    const output = await this.learnRun(p, task, learnPrompt(task, signals, task.planFiles ?? [], selectNotes(effectiveMemory(repo, before) ?? '', []), MAX_NOTES));
    // Read again: you may have answered an earlier note while the agent wrote.
    await this.changeMemory(p.id, (stored) => {
      // A line you deleted from the repository's file since the last look is not learned again.
      const here = notes(repo ?? '');
      const gone = stored.seen.filter((n) => !here.some((h) => h.id === n.id)).map((n) => n.text);
      const state = { ...stored, seen: here, rejected: [...new Set([...stored.rejected, ...gone])].slice(-200) };
      const current = effectiveMemory(repo, state) ?? '';
      const waiting = (state.log ?? []).flatMap((c) => (c.status === 'waiting' && c.op.op !== 'remove' ? [c.op.text] : []));
      const got = this.lessonOps({ ...state, rejected: [...state.rejected, ...waiting] }, current, task, signals, output);
      if (!got) return { state, result: null };
      // The agent read every signal, so with another person's words among them nothing it says applies by itself.
      const other = signals.find((s) => s.by || (s.kind === 'comment' && !s.yours));
      const by = () => (other ? (other.by ?? 'unknown') : undefined);
      return { state: record({ ...state, next: got.next }, current, got.ops, { taskId: task.id, at: new Date().toISOString(), by }), result: null };
    });
    await this.d.store.setCursor(`memory_signals:${task.id}`, '[]');
  }

  private async learnFrom(p: ProjectConfig, task: Task): Promise<void> {
    if (!(await this.d.store.workflow(task.id)).settings.memoryPr) return this.learnHere(p, task);
    const client = await this.d.memoryClient?.(p);
    if (!client) return;
    const key = `memory:${p.id}`;
    // Your Undo, Add or Dismiss made while this runs is kept.
    const save = (s: MemoryState) => this.changeMemory(p.id, (now) => ({ state: { ...s, log: now.log, rejected: [...new Set([...s.rejected, ...now.rejected])].slice(-200) }, result: undefined }));
    // First, what happened to the last memory PR: the agent has to see the file as it stands now.
    let state = await publishMemory(client, { ...emptyState(), ...JSON.parse((await this.d.store.getCursor(key)) || '{}') }, save);
    await save(state);
    const signals = await this.signals(task.id);
    if (!signals.length) return;
    const current = applyOps((await client.fileAt(await client.defaultBranch(), MEMORY_FILE))?.text ?? '', state.pending).text;
    const output = await this.learnRun(p, task, learnPrompt(task, signals, task.planFiles ?? [], selectNotes(current, []), MAX_NOTES));
    const got = this.lessonOps(state, current, task, signals, output);
    if (got) {
      state = { ...state, next: got.next, pending: [...state.pending, ...got.ops] };
      await save(state);
    }
    await this.d.store.setCursor(`memory_signals:${task.id}`, '[]');
    await save(await publishMemory(client, state, save));
  }

  /** The learn agent sees only what it is given: an empty folder, read-only. */
  private async learnRun(p: ProjectConfig, task: Task, prompt: string): Promise<string> {
    const { base, runs } = this.dirs(p, task);
    const { settings } = await this.d.store.workflow(task.id);
    const setup = stepSetup(p, settings, 'fix');
    const model = setup.kind === 'claude-code' ? LEARN_MODEL : setup.model;
    const runner = this.d.runnerFor(p, 'learn', setup.kind);
    const rules = await this.d.loadRules?.(p);
    if (rules) prompt = rulesBlock(rules, false) + prompt;
    const workdir = path.join(base, 'learn');
    fs.rmSync(workdir, { recursive: true, force: true });
    fs.mkdirSync(workdir, { recursive: true });
    fs.mkdirSync(runs, { recursive: true });
    const runId = await this.d.store.startRun({ taskId: task.id, role: 'learn', runner: runner.name, startedAt: new Date().toISOString() });
    const r = await runner.run({ role: 'learn', prompt, workdir, timeoutMs: this.timeoutMs(p), readOnly: true, model });
    const transcript = path.join(runs, `${runId}-learn.log`);
    fs.writeFileSync(transcript, `${prompt}\n\n===== output =====\n${r.raw}`);
    const summary = r.timedOut ? 'timed out' : r.output.slice(0, 500);
    const usage = r.usage || model ? { ...(r.usage ?? {}), ...(model && !r.usage?.model ? { model } : {}) } : null;
    await this.d.store.finishRun(runId, { exitCode: r.exitCode, ok: r.ok, summary, usage, transcriptPath: transcript, limits: r.limits });
    fs.rmSync(workdir, { recursive: true, force: true });
    if (!r.ok) throw new StepError(`learn agent ${r.timedOut ? 'timed out' : 'failed'}: ${summary.slice(0, 300)}`);
    return r.output;
  }
}
