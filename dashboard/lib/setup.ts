import type { SetupCheck, SetupReport } from '@api/types.ts';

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
    return { key: s.key, title: s.title, status: worst(checks), checks: checks.filter((c) => c.status !== 'ok'), href: s.href, action: s.action };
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
