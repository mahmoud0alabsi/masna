import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SetupReport } from '@api/types.ts';
import { setupSteps } from '../lib/setup.ts';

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
