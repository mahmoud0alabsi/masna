// CLI pieces for phase 2: `masna task …`, the pipeline flags of
// `masna project set`, and `masna doctor`, which checks that a pipeline
// project has everything it needs. Secrets are reported by env var name only.

import { BOARD_TOKEN_ENV, LINEAR_LABEL } from './names.ts';
import { CLI } from './setup/cli-name.ts';
import { execFileSync } from 'node:child_process';
import { agentSettings, DEFAULT_BOARD_STATES, DEFAULT_LINEAR_STATES, withLinearStates, type AgentKind, type FactoryConfig, type ProjectConfig } from './config.ts';
import type { TaskState } from './tasks/types.ts';
import { applyConfigPatch } from './api/config-edit.ts';
import { projectCredentials } from './config.ts';
import { resolveWorkflow, type WorkflowSettings } from './workflow/workflow.ts';
import { describeSource, isStack, STACK_NAMES } from './agents/stacks.ts';
import { NoPolicyError } from './gate.ts';
import { githubAccess, type GitHubAccess } from './hosts/identity.ts';

const STATE_LABEL: Record<TaskState, string> = {
  new: 'Queued',
  planning: 'Planning',
  plan_review: 'Waiting for approval',
  test_review: 'Waiting on its tests',
  approved: 'Approved, waiting to build',
  building: 'Building',
  reviewing: 'Reviewing',
  fixing: 'Fixing review findings',
  pr_open: 'PR open',
  done: 'Done',
  cancelled: 'Cancelled',
  stuck: 'Stuck',
};
/** How `masna task list/show` names a task's state. */
export const stateLabel = (s: TaskState): string => STATE_LABEL[s] ?? s;

export type TaskCommand =
  | { kind: 'new'; project: string; title: string; body: string }
  | { kind: 'list'; project: string | undefined }
  | { kind: 'note'; num: number; project?: string; notes: string }
  | { kind: 'show' | 'approve' | 'retry' | 'back-to-plan' | 'cancel' | 'pause' | 'resume' | 'tests' | 'tests-approve'; num: number; project?: string }
  | { kind: 'tests-revise'; num: number; project?: string; notes: string }
  | { kind: 'revise'; num: number; project?: string; notes: string };

export const TASK_USAGE = `usage: masna task new <project> <title> [--body TEXT] [--test-first off|same-agent|separate|hidden] [--plan write|task|off]
       masna task list [project]
       masna task show|approve|retry <task>
       masna task cancel <task> [--keep-status]
       masna task back-to-plan <task>
       masna task pause|resume <task>
       masna task note <task> <note> [--stop]
       masna task revise <task> <notes>
       masna task tests|tests-approve <task>
       masna task tests-revise <task> <notes>`;

export function parseTaskCommand(sub: string | undefined, rest: string[], body = ''): TaskCommand {
  const task = (): { num: number; project?: string } => {
    const m = /^(?:(.+)#)?([1-9]\d*)$/.exec(rest[0] ?? '');
    if (!m) throw new Error(`expected a task number, got "${rest[0] ?? ''}"\n${TASK_USAGE}`);
    return { ...(m[1] ? { project: m[1] } : {}), num: Number(m[2]) };
  };
  switch (sub) {
    case 'new': {
      const [project, ...words] = rest;
      if (!project || !words.length) throw new Error(`usage: masna task new <project> <title> [--body TEXT]`);
      return { kind: 'new', project, title: words.join(' '), body };
    }
    case 'list':
      return { kind: 'list', project: rest[0] };
    case 'show':
    case 'approve':
    case 'retry':
    case 'cancel':
    case 'back-to-plan':
    case 'pause':
    case 'resume':
    case 'tests':
    case 'tests-approve':
      return { kind: sub, ...task() };
    case 'tests-revise': {
      const t = task();
      const notes = rest.slice(1).join(' ').trim();
      if (!notes) throw new Error('task tests-revise needs notes: what the tests should check differently');
      return { kind: 'tests-revise', ...t, notes };
    }
    case 'note': {
      const t = task();
      const notes = rest.slice(1).join(' ').trim();
      if (!notes) throw new Error('task note needs the words: masna task note <task> <note> [--stop]');
      return { kind: 'note', ...t, notes };
    }
    case 'revise': {
      const t = task();
      const notes = rest.slice(1).join(' ').trim();
      if (!notes) throw new Error('task revise needs notes: what the plan should do differently');
      return { kind: 'revise', ...t, notes };
    }
    default:
      throw new Error(TASK_USAGE);
  }
}

export interface PipelineFlags {
  pipeline?: string;
  'push-token-env'?: string;
  'tasks-at-once'?: string;
  'base-branch'?: string;
  'install-before-plan'?: string;
  'allow-unprotected-branch'?: string;
  'delete-branch'?: string;
  'github-login'?: string;
  'linear-team'?: string;
  'linear-key-env'?: string;
  'linear-label'?: string;
  'linear-project'?: string;
  'linear-issues'?: string;
  board?: string;
  'board-token-env'?: string;
  agent?: string;
  reviewer?: string;
  'agent-credential-env'?: string;
  'reviewer-credential-env'?: string;
  'agent-timeout'?: string;
  stack?: string;
  'base-image'?: string;
  'linear-state'?: string[];
  'linear-restart'?: string;
  'linear-sub-issues'?: string;
  'board-restart'?: string;
}

/** Applies the pipeline flags of `masna project set` to a project (config validation happens after). */
export function applyPipelineFlags(p: ProjectConfig, f: PipelineFlags): ProjectConfig {
  const out: ProjectConfig = { ...p };
  if (f.pipeline !== undefined) {
    if (f.pipeline !== 'on' && f.pipeline !== 'off') throw new Error('--pipeline must be on or off');
    out.pipeline = f.pipeline === 'on';
  }
  if (f['push-token-env']) out.pushTokenEnv = f['push-token-env'];
  if (f['base-branch'] !== undefined) {
    const b = f['base-branch'].trim();
    if (b && b !== 'default') out.baseBranch = b;
    else delete out.baseBranch;
  }
  if (f['install-before-plan'] !== undefined) {
    if (f['install-before-plan'] !== 'on' && f['install-before-plan'] !== 'off') throw new Error('--install-before-plan takes on or off');
    if (f['install-before-plan'] === 'on') out.installBeforePlan = true;
    else delete out.installBeforePlan;
  }
  if (f['tasks-at-once'] !== undefined) {
    const n = Number(f['tasks-at-once']);
    if (!Number.isInteger(n) || n < 1) throw new Error('--tasks-at-once must be a whole number, 1 or more');
    if (n === 1) delete out.tasksAtOnce;
    else out.tasksAtOnce = n;
  }
  if (f['allow-unprotected-branch'] !== undefined) {
    const v = f['allow-unprotected-branch'];
    if (v !== 'on' && v !== 'off') throw new Error('--allow-unprotected-branch must be on or off');
    if (v === 'on') out.allowUnprotectedBranch = true;
    else delete out.allowUnprotectedBranch;
  }
  if (f['github-login'] !== undefined) {
    const login = f['github-login'].trim().replace(/^@/, '');
    if (login) out.githubLogin = login;
    else delete out.githubLogin;
  }
  if (f['delete-branch'] !== undefined) {
    const v = f['delete-branch'];
    if (v !== 'on' && v !== 'off') throw new Error('--delete-branch must be on or off');
    if (v === 'on') out.deleteBranch = true;
    else delete out.deleteBranch;
  }
  if (f.board === 'off') delete out.board;
  else if (f.board || f['board-token-env']) {
    const url = f.board ?? p.board?.url;
    if (!url) throw new Error('A GitHub board needs --board (its address, like https://github.com/users/NAME/projects/1)');
    out.board = { url, tokenEnv: f['board-token-env'] ?? p.board?.tokenEnv ?? BOARD_TOKEN_ENV, states: p.board?.states ?? { ...DEFAULT_BOARD_STATES }, ...(p.board?.restartReopened ? { restartReopened: true } : {}) };
  }
  if (f['board-restart'] !== undefined) {
    if (!out.board) throw new Error('--board-restart needs a GitHub board: give --board too');
    if (f['board-restart'] !== 'on' && f['board-restart'] !== 'off') throw new Error('--board-restart takes on or off');
    const { restartReopened: _was, ...board } = out.board;
    out.board = { ...board, ...(f['board-restart'] === 'on' ? { restartReopened: true } : {}) };
  }
  if (f['linear-team'] || f['linear-key-env'] || f['linear-label'] || f['linear-project'] || f['linear-issues']) {
    const prev = p.linear;
    const apiKeyEnv = f['linear-key-env'] ?? prev?.apiKeyEnv;
    const team = f['linear-team'] ?? prev?.team;
    if (!apiKeyEnv) throw new Error('Linear needs --linear-key-env (the env var holding a Linear API key)');
    if (!team) throw new Error('Linear needs --linear-team (the team key, like ENG)');
    const project = f['linear-project'] ?? prev?.project;
    out.linear = { apiKeyEnv, team, label: f['linear-label'] ?? prev?.label ?? LINEAR_LABEL, ...(f['linear-issues'] || prev?.issues ? { issues: (f['linear-issues'] ?? prev?.issues) as 'mine' | 'all' } : {}), states: prev?.states ?? { ...DEFAULT_LINEAR_STATES }, ...(prev?.restartReopened ? { restartReopened: true } : {}), ...(prev?.subIssues ? { subIssues: true } : {}), ...(project ? { project } : {}) };
  }
  if (f['linear-sub-issues'] !== undefined) {
    if (!out.linear) throw new Error('--linear-sub-issues needs Linear: give --linear-team and --linear-key-env too');
    if (f['linear-sub-issues'] !== 'on' && f['linear-sub-issues'] !== 'off') throw new Error('--linear-sub-issues takes on or off');
    const { subIssues: _had, ...linear } = out.linear;
    out.linear = { ...linear, ...(f['linear-sub-issues'] === 'on' ? { subIssues: true } : {}) };
  }
  if (f['linear-restart'] !== undefined) {
    if (!out.linear) throw new Error('--linear-restart needs Linear: give --linear-team and --linear-key-env too');
    if (f['linear-restart'] !== 'on' && f['linear-restart'] !== 'off') throw new Error('--linear-restart takes on or off');
    const { restartReopened: _was, ...linear } = out.linear;
    out.linear = { ...linear, ...(f['linear-restart'] === 'on' ? { restartReopened: true } : {}) };
  }
  if (f['linear-state']?.length) {
    if (!out.linear) throw new Error('--linear-state needs Linear: give --linear-team and --linear-key-env too');
    const changes: Record<string, string> = {};
    for (const item of f['linear-state']) {
      const at = item.indexOf('=');
      if (at < 1) throw new Error(`--linear-state takes STATE=STATUS, e.g. "plan_review=Todo" (got "${item}")`);
      changes[item.slice(0, at).trim()] = item.slice(at + 1);
    }
    out.linear = { ...out.linear, states: withLinearStates(out.linear.states, changes) };
  }
  const agent = { ...(p.agent ?? {}) };
  if (f.agent) agent.runner = f.agent as AgentKind;
  if (f.reviewer) agent.reviewer = f.reviewer as AgentKind;
  if (f['agent-credential-env']) agent.credentialEnv = f['agent-credential-env'];
  if (f['reviewer-credential-env']) agent.reviewerCredentialEnv = f['reviewer-credential-env'];
  if (f['agent-timeout']) agent.timeoutMinutes = Number(f['agent-timeout']);
  if (f.stack && f['base-image']) throw new Error('use --stack or --base-image, not both');
  if (f.stack) {
    if (!isStack(f.stack)) throw new Error(`--stack must be one of ${STACK_NAMES.join(', ')}`);
    agent.stack = f.stack;
    delete agent.baseImage;
    delete agent.image; // a hand-set image from before stacks gives way to the managed one
  }
  if (f['base-image']) {
    agent.baseImage = f['base-image'];
    delete agent.stack;
    delete agent.image;
  }
  if (Object.keys(agent).length) out.agent = agent;
  return out;
}

/** Who the dashboard and CLI approve as: MASNA_USER, else git's user.email. */
export function localActor(
  env: Record<string, string | undefined> = process.env,
  git: () => string = () => execFileSync('git', ['config', '--get', 'user.email'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }),
): string | undefined {
  if (env.MASNA_USER?.trim()) return env.MASNA_USER.trim();
  try {
    return git().trim() || undefined;
  } catch {
    return undefined;
  }
}

export interface DoctorProbe {
  dockerUp(): Promise<boolean>;
  imagePresent(image: string): Promise<boolean>;
  branchProtected(p: ProjectConfig, token: string): Promise<boolean>;
  linearStates(p: ProjectConfig, apiKey: string): Promise<string[]>;
  /** The Status column names of the project's GitHub board. */
  boardColumns(p: ProjectConfig, token: string): Promise<string[]>;
  /** The repo policy's pipeline.test_command, or null when it has none. */
  testCommand(p: ProjectConfig): Promise<string | null>;
  /** The repo policy's pipeline.install_command, or null when it has none. */
  installCommand(p: ProjectConfig): Promise<string | null>;
  /** The Playwright version the repository's browser tests use, or null when it has none. */
  playwrightVersion?(p: ProjectConfig): Promise<string | null>;
  /** How the factory reaches GitHub (default: githubAccess with the doctor's env). */
  access?(p: ProjectConfig): GitHubAccess;
}

/** Who can fix a failing check: you (a browser, a sign-in or a secret), a command, or a change to the project's repo. */
export type FixWho = 'you' | 'cli' | 'repo';

export interface DoctorFix {
  who: FixWho;
  /** A command that fixes it, when there is one. */
  command?: string;
}

export interface DoctorCheck {
  project: string;
  ok: boolean;
  /** Advice: nothing is broken, but something optional is off. Only with ok. */
  warn?: boolean;
  line: string;
  /** Stable name of the check, for --json readers (the setup wizard, the dashboard, agents). */
  id?: string;
  fix?: DoctorFix;
  /** The env var it is about, and the line without its terminal command (see SetupCheck). */
  env?: string;
  brief?: string;
}

/** Everything a pipeline project needs, one line each. Env values are never printed. */
export async function pipelineDoctor(
  cfg: FactoryConfig,
  env: Record<string, string | undefined>,
  probe: DoctorProbe,
  actor: string | undefined = localActor(env, () => ''),
): Promise<DoctorCheck[]> {
  const out: DoctorCheck[] = [];
  const piped = cfg.projects.filter((p) => p.pipeline);
  if (!piped.length) return [{ project: '-', ok: true, id: 'pipeline', line: 'No project has the pipeline on (masna project set <id> --pipeline on --push-token-env NAME).' }];
  const add = (project: string, ok: boolean, line: string, id: string, fix?: DoctorFix, more: Pick<DoctorCheck, 'env' | 'brief'> = {}) => out.push({ project, ok, line, id, ...(ok || !fix ? {} : { fix }), ...(ok ? {} : more) });
  const you = (command?: string): DoctorFix => ({ who: 'you', ...(command ? { command } : {}) });
  // A missing key for Linear or a board only turns that sync off (tasks/wiring.ts): tasks started on
  // the dashboard still run, so it is advice with the key's name attached, not something to fix.
  const optional = (project: string, line: string, id: string, name: string) => out.push({ project, ok: true, warn: true, line, id, fix: you(`${CLI} env set ${name}`), env: name });
  const safe = async <T>(f: () => Promise<T>): Promise<T | Error> => {
    try {
      return await f();
    } catch (e) {
      return e as Error;
    }
  };
  if (cfg.deployment === 'team') add('-', false, 'The task pipeline runs in individual deployments only for now.', 'deployment', you());
  const docker = await probe.dockerUp();
  add('-', docker, docker ? 'Docker is running.' : 'Docker is not running. Start Docker Desktop (or the docker daemon); agents only ever run in containers.', 'docker', you());
  add('-', Boolean(actor), actor ? `Dashboard and CLI approve as ${actor}.` : 'Set MASNA_USER to your email (or git user.email) so you can approve plans from the dashboard.', 'approver', you(`git config --global user.email you@example.com`));

  for (const p of piped) {
    const a = agentSettings(p);
    if (docker) {
      const img = await probe.imagePresent(a.image);
      const what = p.agent?.image ? 'set by hand' : describeSource(a);
      add(p.id, img, img ? `Agent image ${a.image} (${what}) is built.` : `Agent image ${a.image} (${what}) is missing: run masna agent build-image.`, 'agent-image', { who: 'cli', command: `${CLI} agent build-image` }, { brief: `The agents' image for this project is not built yet: ${what}.` });
    }
    if (p.agent?.image) {
      add(p.id, false, `agent.image is set by hand, so Masna cannot build or vouch for it: pick one with --stack ${STACK_NAMES.join('|')}, or --base-image <pinned image>.`, 'agent-image', you(`${CLI} project set ${p.id} --stack node`), { brief: 'This project uses an image you build yourself, so Masna cannot build or check it. Pick a toolchain in its settings instead.' });
    }
    const pw = probe.playwrightVersion ? await safe(() => probe.playwrightVersion!(p)) : null;
    if (typeof pw === 'string' && !p.agent?.image && !p.agent?.baseImage?.includes('playwright')) {
      const cmd = `${CLI} project set ${p.id} --base-image mcr.microsoft.com/playwright:v${pw}-noble`;
      out.push({ project: p.id, ok: true, warn: true, id: 'playwright-image', fix: { who: 'cli', command: cmd }, line: `${p.repo} uses Playwright, and the agents' image has no browsers. Use the matching one: ${cmd}, then ${CLI} agent build-image.`, brief: `${p.repo} uses Playwright, and the agents’ image has no browsers. In the project's settings, choose your own base image: mcr.microsoft.com/playwright:v${pw}-noble` });
    }
    for (const name of projectCredentials(p)) {
      add(p.id, Boolean(env[name]), env[name] ? `${name} is set (agent credential).` : `${name} is not set: the agents cannot sign in.`, 'agent-credential', you(`${CLI} env set ${name}`), { env: name });
    }
    const access = probe.access ? probe.access(p) : githubAccess(p, env);
    const pushed = await safe(() => access.token('push'));
    const push = pushed instanceof Error ? undefined : pushed;
    if (pushed instanceof Error) add(p.id, false, `Masna's GitHub App cannot reach ${p.repo}: ${pushed.message.slice(0, 200)}`, 'github-access', you(`${CLI} github-app status`));
    else if (access.via === 'app') add(p.id, true, `GitHub: everything for ${p.repo} goes through Masna's GitHub App (shows as the bot, not you).`, 'github-access');
    else if (push) add(p.id, true, `${p.pushTokenEnv} is set (push token). Tip: masna github-app create makes Masna act as its own bot instead.`, 'github-access');
    else add(p.id, false, p.pushTokenEnv ? `${p.pushTokenEnv} is not set: Masna cannot push branches or open PRs.` : `No way to push branches or open PRs: run masna github-app create (recommended), or set --push-token-env.`, 'github-access', you(`${CLI} github-app create`), { ...(p.pushTokenEnv ? { env: p.pushTokenEnv } : {}), brief: 'Masna cannot push branches or open PRs yet: connect its GitHub App in Settings.' });
    if (push) {
      const prot = await safe(() => probe.branchProtected(p, push));
      if (prot instanceof Error) add(p.id, false, `Could not check branch protection on ${p.repo}: ${prot.message.slice(0, 160)}`, 'branch-protection', you());
      else if (prot) add(p.id, true, `The default branch of ${p.repo} is protected.`, 'branch-protection');
      else if (p.allowUnprotectedBranch) {
        add(p.id, true, `WARNING: the default branch of ${p.repo} is not protected, allowed for testing only. Masna could push there. Protect it, then run masna project set ${p.id} --allow-unprotected-branch off.`, 'branch-protection');
      } else {
        // Advice, not a fault: setup can finish without it. The push itself still refuses (tasks/pipeline.ts).
        const why = `The default branch of ${p.repo} is not protected, so a task cannot open its pull request yet.`;
        out.push({ project: p.id, ok: true, warn: true, id: 'branch-protection', fix: you(), line: `${why} Protect it on GitHub (require a PR), or allow the push with masna project set ${p.id} --allow-unprotected-branch on.`, brief: `${why} Protect it on GitHub (require a PR), or turn on “Push to an unprotected branch” in the project's settings.` });
      }
    }
    const tc = await safe(() => probe.testCommand(p));
    const untested = { brief: `Masna does not know how to install and test ${p.repo}. It reads that from the file ${p.policyPath} in the repo.` };
    if (tc instanceof NoPolicyError) add(p.id, false, `${p.repo} has no ${p.policyPath} on its default branch, so Masna does not know how to install and test it.`, 'policy-test-command', { who: 'repo' }, untested);
    else if (tc instanceof Error) add(p.id, false, `Could not read the policy of ${p.repo}: ${tc.message.slice(0, 160)}`, 'policy', { who: 'repo' });
    else if (tc) {
      add(p.id, true, `Tests run with: ${tc}`, 'policy-test-command');
      const ic = await safe(() => probe.installCommand(p));
      if (!(ic instanceof Error) && !ic) {
        add(p.id, true, `WARNING: the policy of ${p.repo} has no pipeline.install_command. Each task starts from a fresh checkout, so tests that need dependencies (npm, pip, bundler) fail with "not found". Add one, e.g. install_command: "npm ci".`, 'policy-install-command');
      }
    }
    else add(p.id, false, `The policy of ${p.repo} has no pipeline.test_command, so Masna runs no tests and the reviewer cannot see results. Add one, e.g. pipeline: { test_command: "npm test" }.`, 'policy-test-command', { who: 'repo' }, untested);
    if (p.board) {
      const url = p.board.url;
      const other = cfg.projects.find((x) => x.id !== p.id && x.pipeline && x.board?.url === url);
      if (other) add(p.id, false, `Projects ${p.id} and ${other.id} use the same GitHub board, so a draft card could go to either. Give each project its own board.`, 'board-columns', you());
      const token = env[p.board.tokenEnv];
      if (token) add(p.id, true, `${p.board.tokenEnv} is set (GitHub board).`, 'board-token');
      else optional(p.id, `${p.board.tokenEnv} is not set, so tasks are not picked up from the GitHub board for ${p.id} and its cards are not moved. Tasks you start here still run. The board takes a classic token with the project scope.`, 'board-token', p.board.tokenEnv);
      if (token) {
        const columns = await safe(() => probe.boardColumns(p, token));
        if (columns instanceof Error) add(p.id, false, `Could not read the GitHub board: ${columns.message.slice(0, 200)}`, 'board-columns', you());
        else {
          const has = new Set(columns.map((c) => c.toLowerCase()));
          const missing = [...new Set(Object.values(p.board.states))].filter((s) => !has.has(s.toLowerCase()));
          add(p.id, !missing.length, missing.length
            ? `The GitHub board has no Status column named ${missing.join(', ')}. Add them on the board (Status field settings), or cards stay where they are.`
            : 'The GitHub board has every column Masna uses.', 'board-columns', you());
        }
      }
    }
    if (p.linear) {
      const key = env[p.linear.apiKeyEnv];
      if (key) add(p.id, true, `${p.linear.apiKeyEnv} is set (Linear).`, 'linear-key');
      else optional(p.id, `${p.linear.apiKeyEnv} is not set, so tasks are not picked up from Linear for ${p.id} and its issues are not updated. Tasks you start here still run.`, 'linear-key', p.linear.apiKeyEnv);
      if (key) {
        const states = await safe(() => probe.linearStates(p, key));
        if (states instanceof Error) add(p.id, false, `Could not read Linear team ${p.linear.team}: ${states.message.slice(0, 160)}`, 'linear-states', you());
        else {
          const missing = [...new Set(Object.values(p.linear.states))].filter((s) => !states.includes(s));
          add(p.id, !missing.length, missing.length
            ? `Linear team ${p.linear.team} has no status named ${missing.join(', ')}. Add them in Linear (Settings → Teams → Workflow), or Masna comments instead of moving the issue.`
            : `Linear team ${p.linear.team} has every status Masna uses.`, 'linear-states', you());
        }
      }
    }
  }
  return out;
}

/** `masna project set` flags for the workflow, by flag name → workflow setting. */
export const WORKFLOW_FLAGS: Record<string, keyof WorkflowSettings> = {
  'build-tasks': 'buildTasks',
  plan: 'planMode',
  'plan-approval': 'planApproval',
  review: 'review',
  challenger: 'challenger',
  'fix-rounds': 'fixRounds',
  'block-at': 'blockAt',
  screenshots: 'screenshots',
  'local-ci': 'localCi',
  memory: 'memory',
  'memory-pr': 'memoryPr',
  'fix-pr-comments': 'fixPrComments',
  'ci-fix-rounds': 'ciFixRounds',
  'fix-own-pr-ci': 'fixOwnPrCi',
  'test-first': 'testFirst',
  'test-approval': 'testApproval',
  'specialists-every-round': 'specialistsEveryRound',
  'guard-tests': 'guardTests',
  'review-own-prs': 'reviewOwnPrs',
  'max-review-lines': 'maxReviewLines',
  'review-tests': 'reviewTests',
  'max-task-cost': 'maxTaskCost',
  'web-access': 'webAccess',
  'web-sites': 'webSites',
};

/**
 * Applies --workflow PRESET, --workflow-reset and the per-setting flags. A setting set to
 * "preset" goes back to the preset's value. Returns the project unchanged when no flag is given.
 */
export function applyWorkflowFlags(p: ProjectConfig, f: Record<string, unknown>): ProjectConfig {
  const settings: Record<string, unknown> = {};
  for (const [flag, key] of Object.entries(WORKFLOW_FLAGS)) {
    const v = f[flag];
    if (v === undefined) continue;
    settings[key] = v === 'preset' ? null : v === 'none' && (key === 'challenger' || key === 'maxReviewLines' || key === 'maxTaskCost') ? null : v;
  }
  if (f.model !== undefined) {
    const list = (Array.isArray(f.model) ? f.model : [f.model]).map(String);
    const models: Record<string, string | null> = f['workflow-reset'] ? {} : { ...resolveWorkflow(p.workflow).settings.models };
    for (const item of list) {
      const m = /^([a-z_]+)=(.*)$/.exec(item.trim());
      if (!m) throw new Error(`--model takes STEP=MODEL, e.g. plan=claude-opus-5-5 (got "${item}")`);
      if (m[2] === '' || m[2] === 'preset') delete models[m[1]];
      else models[m[1]] = m[2];
    }
    settings.models = Object.keys(models).length ? models : null;
  }
  const patch: Record<string, unknown> = {};
  if (f.workflow !== undefined) patch.preset = f.workflow;
  if (f['workflow-reset']) patch.reset = true;
  if (Object.keys(settings).length) patch.settings = settings;
  if (!Object.keys(patch).length) return p;
  const r = applyConfigPatch(p, { workflow: patch });
  if ('error' in r) throw new Error(r.error);
  const out: ProjectConfig = { ...p };
  if (r.next.workflow) out.workflow = r.next.workflow;
  else delete out.workflow;
  return out;
}
