import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SetupReport } from '@api/types.ts';
import { buildLabel, checkText, policyIntro, setupAction, setupSteps, since } from '../lib/setup.ts';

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
