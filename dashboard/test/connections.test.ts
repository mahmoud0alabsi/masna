import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SetupReport } from '@api/types.ts';
import { connectionSummary } from '../lib/connections.ts';

const check = (id: string, project: string, status: 'ok' | 'warn' | 'fix', line = `${id} line`) => ({ id, project, status, line });
const report = (checks: ReturnType<typeof check>[]): SetupReport => ({ ok: false, ready: false, checks }) as SetupReport;
const FACTS = { bot: 'masna-bot', linearTeam: 'PER', board: false };

describe('connections summary', () => {
  it('says all connected only when every connection check passes', () => {
    const s = connectionSummary(report([check('github-app', '-', 'ok'), check('docker', '-', 'ok'), check('agent-credential', '-', 'ok'), check('github-access', 'web', 'ok'), check('linear-key', 'web', 'ok')]), 'web', FACTS);
    assert.deepEqual(s, { ok: true, label: 'All connected', detail: 'GitHub bot masna-bot, Linear team PER, Docker.', problems: [] });
  });

  it('counts what is not connected and says where each is fixed', () => {
    const s = connectionSummary(
      report([check('github-app', '-', 'fix', 'No bot'), check('docker', '-', 'fix', 'Docker is not running'), check('github-access', 'web', 'fix', 'Cannot push'), check('linear-key', 'web', 'fix', 'No Linear key'), check('linear-key', 'api', 'fix')]),
      'web',
      { bot: null, linearTeam: 'PER', board: false },
    );
    assert.equal(s.ok, false);
    assert.equal(s.label, '4 not connected');
    assert.equal(s.detail, 'GitHub by token, Linear team PER, Docker.');
    assert.deepEqual(s.problems.map((p) => [p.what, p.line, p.href]), [
      ['GitHub bot', 'No bot', '/settings#github'],
      ['GitHub', 'Cannot push', '/p/web/settings#github'],
      ['Linear', 'No Linear key', '/settings#agents'],
      ['Docker', 'Docker is not running', '/settings#engine'],
    ]);
  });

  it('ignores another project’s checks, warnings, and a missing bot when tokens work', () => {
    const s = connectionSummary(report([check('github-app', '-', 'fix'), check('github-access', 'web', 'ok'), check('board-token', 'api', 'fix'), check('docker', '-', 'warn')]), 'web', { bot: null, linearTeam: null, board: true });
    assert.equal(s.ok, true);
    assert.equal(s.detail, 'GitHub by token, GitHub board, Docker.');
  });

  it('prefers the short line written for the dashboard', () => {
    const s = connectionSummary(report([{ ...check('docker', '-', 'fix', 'long line with a command'), brief: 'Docker is not running: start Docker Desktop. Then retry.' } as never]), 'web', FACTS);
    assert.equal(s.problems[0].line, 'Docker is not running');
    assert.equal(s.label, '1 not connected');
  });
});
