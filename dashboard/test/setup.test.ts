import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SetupReport } from '@api/types.ts';
import { buildLabel, checkText, FIRST_TASK, firstTask, homeShows, openStep, policyIntro, projectSetupProblem, readSetupLeft, setupAction, setupLeft, setupNotice, setupProgress, setupSteps, setupSummary, since } from '../lib/setup.ts';

describe('Get started steps', () => {
  const report: SetupReport = {
    ok: false,
    ready: false,
    checks: [
      { id: 'node', project: '-', status: 'ok', line: 'Node 24' },
      { id: 'docker', project: '-', status: 'ok', line: 'Docker is running.' },
      { id: 'agent-credential', project: '-', status: 'fix', line: 'CLAUDE_CODE_OAUTH_TOKEN is not set', fix: { who: 'you', command: 'masna env set CLAUDE_CODE_OAUTH_TOKEN' } },
      { id: 'github-app', project: '-', status: 'ok', line: 'Masna has its own GitHub App.' },
      { id: 'approver', project: '-', status: 'ok', line: 'You approve plans as me@x.' },
      { id: 'project', project: '-', status: 'ok', line: 'Task pipeline on for web.' },
      { id: 'agent-image', project: 'web', status: 'fix', line: 'Agent image missing', fix: { who: 'cli', command: 'masna agent build-image' } },
      { id: 'policy-test-command', project: 'web', status: 'fix', line: 'no test_command', fix: { who: 'repo' } },
      { id: 'branch-protection', project: 'web', status: 'ok', line: 'protected' },
    ],
  };

  it('groups the checks into the factory steps, then one per project', () => {
    const steps = setupSteps(report);
    assert.deepEqual(steps.map((s) => [s.key, s.status]), [['machine', 'ok'], ['credential', 'fix'], ['github', 'ok'], ['project', 'ok'], ['project:web', 'fix']]);
    assert.equal(steps[1].checks[0].fix?.command, 'masna env set CLAUDE_CODE_OAUTH_TOKEN');
    assert.equal(steps[4].href, '/p/web/settings');
  });

  it('keeps what the passed checks said, for a step that is done', () => {
    const steps = setupSteps(report);
    assert.deepEqual(steps[0].passed, ['Node 24', 'Docker is running.']);
    assert.deepEqual(steps[4].passed, ['protected']);
    assert.ok(steps.every((s) => s.title && s.about));
  });

  it('counts a Docker that cannot see the home folder under the computer step', () => {
    const steps = setupSteps({ ok: false, ready: false, checks: [{ id: 'home-path', project: '-', status: 'fix', line: 'Docker does not see the folder.', fix: { who: 'you' } }] });
    assert.equal(steps.find((s) => s.key === 'machine')!.status, 'fix');
  });

  it('shows only what is left under a step, and the policy starter for a missing test command', () => {
    const web = setupSteps(report).find((s) => s.key === 'project:web')!;
    assert.deepEqual(web.checks.map((c) => c.id), ['agent-image', 'policy-test-command']);
    assert.equal(web.checks[1].fix?.command, 'masna policy suggest web > .masna/policy.yml');
  });
});

describe('Get started without the GitHub bot', () => {
  it('does not repeat the bot step under each project', () => {
    const r: SetupReport = {
      ok: false,
      ready: false,
      checks: [
        { id: 'github-app', project: '-', status: 'fix', line: 'no App', fix: { who: 'you', command: 'masna github-app create' } },
        { id: 'github-access', project: 'web', status: 'fix', line: 'No way to push', fix: { who: 'you', command: 'masna github-app create' } },
        { id: 'policy', project: 'web', status: 'fix', line: 'Could not read the policy', fix: { who: 'repo' } },
        { id: 'agent-image', project: 'web', status: 'ok', line: 'built' },
      ],
    };
    const web = setupSteps(r).find((s) => s.key === 'project:web')!;
    assert.equal(web.status, 'fix');
    assert.deepEqual(web.checks.map((c) => c.id), ['github-first']);
  });
  it('marks a project only for a check of its own, not for the bot every project waits for', () => {
    const noBot: SetupReport = { ok: false, ready: false, checks: [
      { id: 'github-app', project: '-', status: 'fix', line: 'no App' },
      { id: 'github-access', project: 'web', status: 'fix', line: 'No way to push' },
      { id: 'agent-image', project: 'api', status: 'fix', line: 'Agent image missing' },
      { id: 'linear-key', project: 'docs', status: 'warn', line: 'No key' },
    ] };
    assert.equal(projectSetupProblem(noBot, 'web'), false);
    assert.equal(projectSetupProblem(noBot, 'api'), true);
    assert.equal(projectSetupProblem(noBot, 'docs'), false);
    assert.equal(projectSetupProblem(noBot, 'unknown'), false);
    assert.equal(projectSetupProblem(null, 'web'), false);
  });
});

describe('Get started buttons', () => {
  const image = { id: 'agent-image', project: 'web', status: 'fix', line: 'Missing: run masna agent build-image.', brief: 'Not built yet.', fix: { who: 'cli', command: 'masna agent build-image' } } as const;

  it('gives each check that needs a command its button or form', () => {
    assert.equal(setupAction(image), 'build-image');
    assert.equal(setupAction({ ...image, fix: { who: 'you', command: 'x' } }), null, 'an image set by hand is not Masna\'s to build');
    assert.equal(setupAction({ id: 'agent-credential', project: '-', status: 'fix', line: '', env: 'CLAUDE_CODE_OAUTH_TOKEN' }), 'claude');
    assert.equal(setupAction({ id: 'linear-key', project: 'web', status: 'fix', line: '', env: 'LINEAR_API_KEY' }), 'key');
    assert.equal(setupAction({ id: 'project', project: '-', status: 'warn', line: '' }), 'pipeline');
    assert.equal(setupAction({ id: 'project', project: '-', status: 'fix', line: '' }), null, 'adding one is on the Settings page');
    assert.equal(setupAction({ id: 'approver', project: '-', status: 'fix', line: '' }), 'approver');
    assert.equal(setupAction({ id: 'policy-test-command', project: 'web', status: 'fix', line: '' }), 'policy');
    assert.equal(setupAction({ id: 'policy', project: 'web', status: 'fix', line: '' }), null, 'a file that cannot be read is fixed by hand');
    assert.equal(setupAction({ id: 'docker', project: '-', status: 'fix', line: '' }), null);
  });

  it('keeps the command as the second way, and drops it in the Mac app', () => {
    assert.deepEqual(checkText(image, { hasButton: true, desktop: false }), { line: 'Not built yet.', command: 'masna agent build-image' });
    assert.deepEqual(checkText(image, { hasButton: true, desktop: true }), { line: 'Not built yet.', command: null });
    assert.deepEqual(checkText(image, { hasButton: false, desktop: false }), { line: image.line, command: 'masna agent build-image' });
    assert.equal(checkText(image, { hasButton: false, desktop: true }).command, null);
  });

  it('drops the terminal\'s WARNING mark from advice', () => {
    const c = { id: 'branch-protection', project: 'web', status: 'warn', line: 'WARNING: the default branch is not protected.' } as const;
    assert.equal(checkText(c, { hasButton: false, desktop: false }).line, 'The default branch is not protected.');
  });

  it('offers Add project only until there is one', () => {
    const step = (status: 'fix' | 'warn') => setupSteps({ ok: false, ready: false, checks: [{ id: 'project', project: '-', status, line: '' }] }).find((s) => s.key === 'project')!;
    assert.equal(step('fix').action, 'Add project');
    assert.equal(step('warn').href, undefined);
  });

  it('says how far a build is', () => {
    assert.deepEqual(buildLabel({ n: 1, of: 1, step: '[factory-tools 2/3] RUN npm ci' }), { title: 'Building the agents’ image: step 2 of 3', detail: 'RUN npm ci' });
    assert.deepEqual(buildLabel({ n: 2, of: 3, step: null }), { title: 'Building the agents’ image (image 2 of 3)…', detail: null });
    assert.equal(since('2026-01-01T00:00:00Z', Date.parse('2026-01-01T00:02:05Z')), '2m 05s');
  });

  it('says what the policy pull request changes and where its commands come from', () => {
    const v = { path: '.masna/policy.yml', exists: false, test: 'npm test', evidence: ['package.json', 'yarn.lock'] };
    assert.match(policyIntro(v), /adds \.masna\/policy\.yml .* guessed from package\.json and yarn\.lock, so check them\.$/);
    assert.match(policyIntro({ ...v, test: '' }), /does not say how to run the tests/);
    assert.match(policyIntro({ ...v, exists: true, evidence: [] }), /leaves the rest of the file as it is\.$/);
  });
});

const check = (id: string, status: 'ok' | 'warn' | 'fix', project = '-') => ({ id, project, status, line: `${id} ${status}` });
const reportOf = (...checks: ReturnType<typeof check>[]): SetupReport => ({ ok: !checks.some((c) => c.status === 'fix'), ready: false, checks });
const FRESH = reportOf(check('docker', 'fix'), check('agent-credential', 'fix'), check('github-app', 'fix'), check('approver', 'fix'), check('project', 'fix'));
const PARTLY = reportOf(check('docker', 'ok'), check('agent-credential', 'ok'), check('github-app', 'fix'), check('approver', 'ok'), check('project', 'ok'), check('agent-image', 'fix', 'web'));
const OPTIONAL = reportOf(check('docker', 'ok'), check('agent-credential', 'warn'), check('github-app', 'ok'), check('project', 'ok'), check('branch-protection', 'warn', 'web'));
const ALL = reportOf(check('docker', 'ok'), check('agent-credential', 'ok'), check('github-app', 'ok'), check('project', 'ok'), check('agent-image', 'ok', 'web'));

describe('Get started: the first task, the open step and the count', () => {
  const tasks = { hasTask: false, takesTasks: true };

  it('opens the first step that needs you, in order, and holds the first task back', () => {
    const steps = setupSteps(FRESH);
    const first = firstTask(steps, tasks);
    assert.deepEqual(first, { state: 'later', why: 'Opens once the steps above are done.' });
    assert.equal(openStep(steps, first), 'machine');
    assert.deepEqual(setupProgress(steps, first), { done: 0, total: 6, required: 5, optional: 0 });
    assert.equal(setupSummary(setupProgress(steps, first), first), '5 steps left before your first task.');
  });

  it('moves on to the next undone step when the earlier ones are done', () => {
    const steps = setupSteps(PARTLY);
    const first = firstTask(steps, tasks);
    assert.equal(openStep(steps, first), 'github');
    assert.deepEqual(setupProgress(steps, first), { done: 3, total: 6, required: 2, optional: 0 });
  });

  it('opens the first task once nothing needs fixing, before the optional steps', () => {
    const steps = setupSteps(OPTIONAL);
    const first = firstTask(steps, tasks);
    assert.equal(first.state, 'needs-you');
    assert.equal(openStep(steps, first), FIRST_TASK);
    assert.equal(setupSummary(setupProgress(steps, first), first), 'Everything a task needs is in place. Start your first one. 2 optional steps are left.');
  });

  it('opens an optional step when tasks have been started already', () => {
    const steps = setupSteps(OPTIONAL);
    const first = firstTask(steps, { hasTask: true, takesTasks: true });
    assert.equal(openStep(steps, first), 'credential');
    assert.equal(setupSummary(setupProgress(steps, first), first), 'Masna is ready. 2 optional steps are left.');
  });

  it('says so when everything is done, and opens nothing', () => {
    const steps = setupSteps(ALL);
    const first = firstTask(steps, { hasTask: true, takesTasks: true });
    assert.equal(openStep(steps, first), null);
    const p = setupProgress(steps, first);
    assert.deepEqual([p.done, p.total], [6, 6]);
    assert.equal(setupSummary(p, first), 'Everything is set up.');
  });

  it('does not offer a task where no project takes tasks', () => {
    const steps = setupSteps(reportOf(check('docker', 'ok'), check('github-app', 'ok'), check('project', 'warn')));
    const first = firstTask(steps, { hasTask: false, takesTasks: false });
    assert.equal(first.state, 'later');
    assert.match(first.why!, /only judges pull requests/);
    assert.equal(openStep(steps, first), 'project');
  });

  it('speaks of running again when setup breaks on a computer that has tasks', () => {
    const steps = setupSteps(PARTLY);
    const first = firstTask(steps, { hasTask: true, takesTasks: true });
    assert.equal(setupSummary(setupProgress(steps, first), first), '2 steps left before Masna can run a task again.');
  });
});

describe('What / shows', () => {
  it('waits until it knows the projects, the setup and, when setup is not ok, whether there is work', () => {
    assert.equal(homeShows({ projects: null, ok: true, hasWork: null }), 'wait');
    assert.equal(homeShows({ projects: ['a', 'b'], ok: null, hasWork: true }), 'wait');
    assert.equal(homeShows({ projects: ['a', 'b'], ok: false, hasWork: null }), 'wait');
  });

  it('sends a first run to Get started: no project, or setup unfinished with nothing to show', () => {
    assert.equal(homeShows({ projects: [], ok: null, hasWork: null }), 'get-started');
    assert.equal(homeShows({ projects: [], ok: true, hasWork: null }), 'get-started');
    assert.equal(homeShows({ projects: ['a'], ok: false, hasWork: false }), 'get-started');
    assert.equal(homeShows({ projects: ['a', 'b'], ok: false, hasWork: false }), 'get-started');
  });

  it('keeps the Inbox when setup breaks on a computer that already has work', () => {
    assert.equal(homeShows({ projects: ['a', 'b'], ok: false, hasWork: true }), 'inbox');
    assert.deepEqual(homeShows({ projects: ['a'], ok: false, hasWork: true }), { project: 'a' });
  });

  it('shows the Inbox when setup is ok, without asking whether there is work', () => {
    assert.equal(homeShows({ projects: ['a', 'b'], ok: true, hasWork: null }), 'inbox');
  });

  it('opens the only project when there is one', () => {
    assert.deepEqual(homeShows({ projects: ['web'], ok: true, hasWork: null }), { project: 'web' });
  });
});

describe('The Inbox line about setup', () => {
  it('says nothing before the checks are known, or when nothing is left', () => {
    assert.equal(setupNotice(null), null);
    assert.equal(setupNotice(setupLeft(ALL)), null);
  });

  it('counts the steps a task cannot run without', () => {
    assert.deepEqual(setupNotice(setupLeft(PARTLY)), { text: '2 setup steps left before a task can run' });
    assert.equal(setupNotice(setupLeft(reportOf(check('docker', 'fix'))))!.text, '1 setup step left before a task can run');
  });

  it('says nothing about optional steps: the sidebar has them', () => {
    assert.equal(setupNotice(setupLeft(OPTIONAL)), null);
    assert.equal(setupNotice(setupLeft(reportOf(check('project', 'warn')))), null);
  });

  it('counts what is left, and names the optional steps so a new one is noticed', () => {
    assert.equal(setupLeft(null), null);
    assert.deepEqual(setupLeft(ALL), { required: 0, optional: 0, sig: '' });
    assert.deepEqual(setupLeft(OPTIONAL), { required: 0, optional: 2, sig: 'credential project:web' });
    assert.equal(setupLeft(PARTLY)!.required, 2);
    assert.equal(setupLeft(reportOf(...OPTIONAL.checks, check('branch-protection', 'warn', 'api')))!.sig, 'credential project:web project:api');
  });

  it('reads what the browser kept of it, and nothing else', () => {
    assert.deepEqual(readSetupLeft(JSON.stringify({ required: 1, optional: 2, sig: 'a b' })), { required: 1, optional: 2, sig: 'a b' });
    for (const bad of [null, '', '{', '[]', '"x"', '{"required":1}', '{"required":-1,"optional":0,"sig":""}', '{"required":1.5,"optional":0,"sig":""}', '{"required":1,"optional":0,"sig":3}']) assert.equal(readSetupLeft(bad), null, String(bad));
  });

  it('counts a missing Linear key or board token as an optional step with its key form, never as one that blocks a task', () => {
    const key = { id: 'linear-key', project: 'web', status: 'warn' as const, line: 'LINEAR_API_KEY is not set, so tasks are not picked up from Linear for web and its issues are not updated. Tasks you start here still run.', fix: { who: 'you' as const, command: 'masna env set LINEAR_API_KEY' }, env: 'LINEAR_API_KEY' };
    const r: SetupReport = { ...ALL, checks: [...ALL.checks, key, { ...key, id: 'board-token', project: 'api', env: 'MASNA_BOARD_TOKEN' }] };
    const steps = setupSteps(r);
    assert.deepEqual(steps.filter((s) => s.status !== 'ok').map((s) => [s.key, s.status]), [['project:web', 'warn'], ['project:api', 'warn']]);
    assert.equal(setupAction(key), 'key');
    assert.equal(setupNotice(setupLeft(r)), null);
    assert.deepEqual(setupLeft(r), { required: 0, optional: 2, sig: 'project:web project:api' });
    const first = firstTask(steps, { hasTask: false, takesTasks: true });
    assert.equal(first.state, 'needs-you');
    assert.equal(setupSummary(setupProgress(steps, first), first), 'Everything a task needs is in place. Start your first one. 2 optional steps are left.');
    assert.deepEqual(homeShows({ projects: ['web', 'api'], ok: r.ok, hasWork: null }), 'inbox');
  });
});
