import type { ImageBuildView, PolicyFileView, SetupCheck, SetupReport } from '@api/types.ts';

export interface SetupStep {
  key: string;
  title: string;
  /** fix: something is missing; warn: optional or advice; ok: done. */
  status: 'ok' | 'warn' | 'fix';
  /** The checks that are not ok, to show under the step. */
  checks: SetupCheck[];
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
  return { line: o.hasButton || o.desktop ? (c.brief ?? c.line) : c.line, command: usable ? command : null };
}

const worst = (checks: SetupCheck[]): SetupStep['status'] => (checks.some((c) => c.status === 'fix') ? 'fix' : checks.some((c) => c.status === 'warn') ? 'warn' : 'ok');

/** Factory-level steps, in the order a new setup goes through them. */
const STEPS: { key: string; ids: string[]; title: string; href?: string; action?: string }[] = [
  { key: 'machine', ids: ['node', 'git', 'docker', 'home'], title: 'This machine can run agents' },
  { key: 'credential', ids: ['agent-credential'], title: 'The agents can sign in' },
  { key: 'github', ids: ['github-app'], title: 'Masna has its own GitHub bot', href: '/settings#github', action: 'Connect GitHub' },
  { key: 'approver', ids: ['approver'], title: 'You can approve plans', href: '/settings#you', action: 'Open settings' },
  { key: 'project', ids: ['project'], title: 'A repo to work on, with the task pipeline on', href: '/settings#projects', action: 'Add project' },
];

const GITHUB_IDS = new Set(['github-access', 'branch-protection', 'policy', 'policy-test-command', 'policy-install-command']);

/** Groups the setup checks into a short checklist: the factory's steps, then one step per project. */
export function setupSteps(r: SetupReport): SetupStep[] {
  const factory = r.checks.filter((c) => c.project === '-');
  const steps: SetupStep[] = STEPS.map((s) => {
    const checks = factory.filter((c) => s.ids.includes(c.id));
    // Once there is a project, what is left is its pipeline, not adding another.
    const link = s.key === 'project' && worst(checks) !== 'fix' ? {} : { href: s.href, action: s.action };
    return { key: s.key, title: s.title, status: worst(checks), checks: checks.filter((c) => c.status !== 'ok'), ...link };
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
      title: `${id} is ready for tasks`,
      status: noBot ? 'fix' : worst(checks),
      checks: left,
      href: `/p/${encodeURIComponent(id)}/settings`,
      action: 'Project settings',
    });
  }
  return steps;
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
