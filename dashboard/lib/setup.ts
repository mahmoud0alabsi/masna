import type { ImageBuildView, PolicyFileView, SetupCheck, SetupReport } from '@api/types.ts';

export interface SetupStep {
  key: string;
  title: string;
  /** One sentence saying what the step is for. */
  about: string;
  /** fix: something is missing; warn: optional or advice; ok: done. */
  status: 'ok' | 'warn' | 'fix';
  /** The checks that are not ok, to show under the step. */
  checks: SetupCheck[];
  /** What the checks that passed said, to show under a step that is done. */
  passed: string[];
  href?: string;
  action?: string;
}

/** What the dashboard can do about a check in place: a button or a small form. */
export type SetupAction = 'build-image' | 'claude' | 'key' | 'pipeline' | 'policy' | 'approver';

export const CLAUDE_TOKEN = 'CLAUDE_CODE_OAUTH_TOKEN';

export function setupAction(c: SetupCheck): SetupAction | null {
  if (c.id === 'agent-image' && c.fix?.who === 'cli') return 'build-image';
  if (c.id === 'project' && c.status === 'warn') return 'pipeline';
  if (c.id === 'policy-test-command' && c.status === 'fix') return 'policy';
  if (c.id === 'approver') return 'approver';
  if (c.env === CLAUDE_TOKEN) return 'claude';
  return c.env ? 'key' : null;
}

/**
 * What a check shows: its line, and its terminal command unless there is no `masna` command to run it
 * with (the Mac app). There, and next to a button, the line does not explain the command either.
 */
export function checkText(c: SetupCheck, o: { hasButton: boolean; desktop: boolean }): { line: string; command: string | null } {
  const command = c.fix?.command ?? null;
  const usable = command !== null && (!o.desktop || (!o.hasButton && !/^masna /.test(command)));
  // The terminal marks advice with a leading WARNING; here the step already says it is optional.
  const line = (o.hasButton || o.desktop ? (c.brief ?? c.line) : c.line).replace(/^WARNING:\s*(.)/, (_, first: string) => first.toUpperCase());
  return { line, command: usable ? command : null };
}

const worst = (checks: SetupCheck[]): SetupStep['status'] => (checks.some((c) => c.status === 'fix') ? 'fix' : checks.some((c) => c.status === 'warn') ? 'warn' : 'ok');

const passed = (checks: SetupCheck[]): string[] => checks.filter((c) => c.status === 'ok').map((c) => c.line);

/** Factory-level steps, in the order a new setup goes through them. */
const STEPS: { key: string; ids: string[]; title: string; about: string; href?: string; action?: string }[] = [
  { key: 'machine', ids: ['node', 'git', 'docker', 'home-path', 'home'], title: 'Get this computer ready', about: 'Agents only ever work inside Docker containers on this computer, so it needs Node, git and Docker.' },
  { key: 'credential', ids: ['agent-credential'], title: 'Sign the agents in', about: 'The agents use your own Claude subscription or API key. It stays on this computer.' },
  { key: 'github', ids: ['github-app'], title: 'Connect GitHub', about: 'Masna reads, pushes and opens pull requests as its own bot, never as you.', href: '/settings#github', action: 'Connect GitHub' },
  { key: 'approver', ids: ['approver'], title: 'Say who approves plans', about: 'Your email goes with each approval.', href: '/settings#you', action: 'Open settings' },
  { key: 'project', ids: ['project'], title: 'Add a project', about: 'The GitHub repository Masna should work on.', href: '/settings#projects', action: 'Add project' },
];

const GITHUB_IDS = new Set(['github-access', 'branch-protection', 'policy', 'policy-test-command', 'policy-install-command']);

/** Groups the setup checks into a short checklist: the factory's steps, then one step per project. */
export function setupSteps(r: SetupReport): SetupStep[] {
  const factory = r.checks.filter((c) => c.project === '-');
  const steps: SetupStep[] = STEPS.map((s) => {
    const checks = factory.filter((c) => s.ids.includes(c.id));
    // Once there is a project, what is left is its pipeline, not adding another.
    const link = s.key === 'project' && worst(checks) !== 'fix' ? {} : { href: s.href, action: s.action };
    return { key: s.key, title: s.title, about: s.about, status: worst(checks), checks: checks.filter((c) => c.status !== 'ok'), passed: passed(checks), ...link };
  }).filter((s) => s.status !== 'ok' || s.key !== 'approver');

  // Without the GitHub bot, a project's GitHub checks only repeat that step (and private repos cannot be read).
  const noBot = steps.find((s) => s.key === 'github')?.status === 'fix';
  const projects = [...new Set(r.checks.filter((c) => c.project !== '-').map((c) => c.project))];
  for (const id of projects) {
    const checks = r.checks.filter((c) => c.project === id && !(noBot && GITHUB_IDS.has(c.id) && c.status !== 'ok'));
    const left: SetupCheck[] = checks
      .filter((c) => c.status !== 'ok')
      .map((c) => (c.id === 'policy-test-command' && c.status === 'fix' ? { ...c, fix: { who: 'repo', command: `masna policy suggest ${id} > .masna/policy.yml` } } : c));
    if (noBot) left.push({ id: 'github-first', project: id, status: 'warn', line: 'Its GitHub checks run once Masna has its GitHub bot (the step above).' });
    steps.push({
      key: `project:${id}`,
      title: `Finish setting up ${id}`,
      about: 'What this repository needs before agents can build and test in it.',
      status: noBot ? 'fix' : worst(checks),
      checks: left,
      passed: passed(checks),
      href: `/p/${encodeURIComponent(id)}/settings`,
      action: 'Project settings',
    });
  }
  return steps;
}

/** The last step of setup: starting a task. It opens once nothing above it still needs fixing. */
export const FIRST_TASK = 'first-task';

export interface FirstTask {
  /** done: a task exists; needs-you: ready to start one; later: something above comes first. */
  state: 'done' | 'needs-you' | 'later';
  /** Why it cannot be started yet. */
  why?: string;
}

/**
 * `hasTask`: any project has a task already. `takesTasks`: a project has the task pipeline on
 * (without one Masna only judges pull requests, which is a way to use it, not a fault).
 */
export function firstTask(steps: SetupStep[], o: { hasTask: boolean; takesTasks: boolean }): FirstTask {
  if (o.hasTask) return { state: 'done' };
  if (steps.some((s) => s.status === 'fix')) return { state: 'later', why: 'Opens once the steps above are done.' };
  if (!o.takesTasks) return { state: 'later', why: 'Tasks are off: Masna only judges pull requests here. Turn on the task pipeline for a project to start tasks.' };
  return { state: 'needs-you' };
}

export interface SetupProgress {
  /** Steps that are done, of `total` (the first task counts as one). */
  done: number;
  total: number;
  /** Steps that must be done before a task can run. */
  required: number;
  /** Steps Masna works without. */
  optional: number;
}

export function setupProgress(steps: SetupStep[], first: FirstTask): SetupProgress {
  const count = (status: SetupStep['status']) => steps.filter((s) => s.status === status).length;
  return { done: count('ok') + (first.state === 'done' ? 1 : 0), total: steps.length + 1, required: count('fix'), optional: count('warn') };
}

/** The step that is open when the page loads: the next one to do, in order. Null when nothing is left. */
export function openStep(steps: SetupStep[], first: FirstTask): string | null {
  const next = steps.find((s) => s.status === 'fix');
  if (next) return next.key;
  if (first.state === 'needs-you') return FIRST_TASK;
  return steps.find((s) => s.status === 'warn')?.key ?? null;
}

const stepsText = (n: number, kind = '') => `${n} ${kind}step${n === 1 ? '' : 's'}`;

/** The sentence under the page's opening line: what is left before the first task. */
export function setupSummary(p: SetupProgress, first: FirstTask): string {
  const optional = p.optional ? ` ${stepsText(p.optional, 'optional ')} ${p.optional === 1 ? 'is' : 'are'} left.` : '';
  if (p.required) return `${stepsText(p.required)} left before ${first.state === 'done' ? 'Masna can run a task again' : 'your first task'}.`;
  if (first.state === 'needs-you') return `Everything a task needs is in place. Start your first one.${optional}`;
  if (first.state === 'later') return `Nothing is broken. Masna judges pull requests; tasks are off.${optional}`;
  return p.optional ? `Masna is ready.${optional}` : 'Everything is set up.';
}

/** What `/` shows. Setup takes the page only on a first run; after that it is one line on the Inbox. */
export type HomeShows = 'wait' | 'get-started' | 'inbox' | { project: string };

/**
 * `ok`: no setup check needs fixing (null while that is not known). `hasWork`: a task or a judged
 * pull request exists (null while not known; only asked for when setup is not ok).
 * No project yet, or setup not ok with nothing to show: Get started. Setup not ok on a computer
 * that already has work keeps its Inbox, since a review does not wait for Docker. One project's
 * Inbox is the whole Inbox, so `/` opens that project.
 */
export function homeShows(i: { projects: string[] | null; ok: boolean | null; hasWork: boolean | null }): HomeShows {
  if (!i.projects) return 'wait';
  if (!i.projects.length) return 'get-started';
  if (i.ok === null) return 'wait';
  if (!i.ok) {
    if (i.hasWork === null) return 'wait';
    if (!i.hasWork) return 'get-started';
  }
  return i.projects.length === 1 ? { project: i.projects[0] } : 'inbox';
}

/** What is left of setup: steps a task cannot run without, and steps Masna works without. */
export interface SetupLeft {
  required: number;
  optional: number;
  /** Names the optional steps that are left, so hiding Get started lasts only until a new one appears. */
  sig: string;
}

/** Null while the checks are not known. */
export function setupLeft(r: SetupReport | null): SetupLeft | null {
  if (!r) return null;
  const steps = setupSteps(r);
  const optional = steps.filter((s) => s.status === 'warn');
  return { required: steps.filter((s) => s.status === 'fix').length, optional: optional.length, sig: optional.map((s) => s.key).join(' ') };
}

/** What was left on the last visit, as the browser kept it: anything else is not known. */
export function readSetupLeft(raw: string | null): SetupLeft | null {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== 'object') return null;
    const { required, optional, sig } = v as Record<string, unknown>;
    const count = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;
    return count(required) && count(optional) && typeof sig === 'string' ? { required, optional, sig } : null;
  } catch {
    return null;
  }
}

/** How many steps must still be done before a task can run. */
export function requiredStepsLeft(r: SetupReport | null): number {
  return setupLeft(r)?.required ?? 0;
}

/**
 * The one line the Inbox shows about setup, or null: only for steps a task cannot run without.
 * Optional steps are the sidebar's Get started item, not a line on the Inbox.
 */
export function setupNotice(r: SetupReport | null): { text: string } | null {
  const required = requiredStepsLeft(r);
  return required ? { text: `${stepsText(required, 'setup ')} left before a task can run` } : null;
}

/** Whether a project has a setup check of its own to fix (not one that only repeats a step of this computer). */
export function projectSetupProblem(r: SetupReport | null, project: string): boolean {
  if (!r) return false;
  const step = setupSteps(r).find((s) => s.key === `project:${project}`);
  return Boolean(step?.checks.some((c) => c.status === 'fix'));
}

/** A running build in words: which image, and Docker's own step under it. */
export function buildLabel(b: Pick<ImageBuildView, 'n' | 'of' | 'step'>): { title: string; detail: string | null } {
  const which = b.of > 1 ? ` (image ${b.n} of ${b.of})` : '';
  const m = b.step ? /^\[(?:.*\s)?(\d+)\/(\d+)\]\s+(.*)$/.exec(b.step) : null;
  if (!m) return { title: `Building the agents’ image${which}…`, detail: b.step };
  return { title: `Building the agents’ image${which}: step ${m[1]} of ${m[2]}`, detail: m[3] };
}

/** Time since an ISO moment as "40s" or "2m 05s". */
export function since(iso: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** What the policy form says above its fields. */
export function policyIntro(v: Pick<PolicyFileView, 'path' | 'exists' | 'evidence' | 'test'>): string {
  const what = v.exists
    ? `Masna adds the commands to ${v.path} in a pull request and leaves the rest of the file as it is.`
    : `Masna adds ${v.path} in a pull request, with these commands and starting rules for which changes need a person.`;
  if (!v.evidence.length) return what;
  const from = v.evidence.join(' and ');
  return `${what} ${v.test ? `The commands are guessed from ${from}, so check them.` : `${from} does not say how to run the tests, so write that yourself.`}`;
}
