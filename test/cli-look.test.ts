import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { COMMANDS, commandHelp, FULL_HELP, OVERVIEW, shortHelp } from '../src/cli-help.ts';
import { bare } from '../src/setup/clack-io.ts';
import { checksSummary, formatChecks } from '../src/setup/checks.ts';
import { colors, colorWanted, didYouMean, errorText, plain } from '../src/ui.ts';

const root = path.join(import.meta.dirname, '..');
const cli = (...args: string[]) =>
  spawnSync(process.execPath, ['src/cli.ts', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, MASNA_HOME: '/nonexistent/masna-test', NO_COLOR: '1', FORCE_COLOR: undefined } });

describe('colour', () => {
  it('only for a terminal, NO_COLOR wins, FORCE_COLOR forces', () => {
    assert.equal(colorWanted({ isTTY: true }, { TERM: 'xterm' }), true);
    assert.equal(colorWanted({ isTTY: false }, {}), false);
    assert.equal(colorWanted({ isTTY: true }, { TERM: 'dumb' }), false);
    assert.equal(colorWanted({ isTTY: true }, { NO_COLOR: '1' }), false);
    assert.equal(colorWanted({ isTTY: false }, { FORCE_COLOR: '1' }), true);
  });

  it('errors: a red ✗ line, then dimmed help', () => {
    assert.equal(errorText('no such task\nusage: masna task show <id>', plain), '✗ no such task\nusage: masna task show <id>');
    assert.match(errorText('boom', colors(true)), /^\x1b\[31m✗ boom/);
  });

  it('suggests the command you probably meant', () => {
    assert.equal(didYouMean('docter', COMMANDS), 'doctor');
    assert.equal(didYouMean('tsak', COMMANDS), 'task');
    assert.equal(didYouMean('xyzzy', COMMANDS), null);
  });
});

describe('help', () => {
  it('the overview fits on one screen and lists every command', () => {
    const text = shortHelp(plain);
    assert.ok(text.split('\n').length <= 35, `${text.split('\n').length} lines`);
    const listed = OVERVIEW.flatMap(([, rows]) => rows.flatMap(([name]) => name.split(', ')));
    for (const c of COMMANDS.filter((x) => x !== 'help' && x !== 'version')) assert.ok(listed.includes(c), c);
  });

  it('every command has its own help, cut from the full reference', () => {
    for (const c of COMMANDS.filter((x) => x !== 'help' && x !== 'version')) {
      const h = commandHelp(c, plain);
      assert.ok(h, c);
      assert.ok(h!.includes(`masna ${c}`), c);
    }
    assert.match(commandHelp('project', plain)!, /--fix-rounds 0-5/);
    assert.doesNotMatch(commandHelp('project', plain)!, /masna github-app/);
    assert.match(commandHelp('environment', plain)!, /MASNA_HOME/);
    assert.equal(commandHelp('nope', plain), null);
  });

  it('masna <command> --help, masna help all and a mistyped command', () => {
    assert.match(cli('task', '--help').stdout, /^  masna task new/m);
    assert.equal(cli('help', 'all').stdout.trim(), FULL_HELP.trim());
    const typo = cli('docter');
    assert.equal(typo.status, 1);
    assert.match(typo.stderr, /^✗ unknown command "docter"\. Did you mean masna doctor\?/);
  });
});

describe('doctor and setup output', () => {
  const checks = [
    { id: 'node', project: '-', status: 'ok' as const, line: 'Node 24 is new enough.' },
    { id: 'agent-credential', project: '-', status: 'fix' as const, line: 'CLAUDE_CODE_OAUTH_TOKEN is not set.', fix: { who: 'you' as const, command: 'masna env set CLAUDE_CODE_OAUTH_TOKEN' } },
    { id: 'policy', project: 'web', status: 'warn' as const, line: 'No .masna/policy.yml yet.' },
  ];

  it('groups by project with ✓ ! ✗ and the fix underneath', () => {
    assert.equal(
      formatChecks(checks),
      '  ✓ Node 24 is new enough.\n  ✗ CLAUDE_CODE_OAUTH_TOKEN is not set.\n    → masna env set CLAUDE_CODE_OAUTH_TOKEN\n\nweb\n  ! No .masna/policy.yml yet.',
    );
    assert.equal(checksSummary(checks), '1 to fix, 1 warning');
    assert.equal(checksSummary([checks[0]]), 'all good');
  });

  it('masna doctor --json is unchanged JSON, without colour or spinner', () => {
    const r = spawnSync(process.execPath, ['src/cli.ts', 'doctor', '--json'], { cwd: root, encoding: 'utf8', env: { ...process.env, MASNA_HOME: '/nonexistent/masna-test', FORCE_COLOR: '1' } });
    const report = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(report), ['ok', 'ready', 'checks']);
    assert.doesNotMatch(r.stdout, /\x1b\[/);
  });

  it('turns plain-prompt questions into bare ones for the guided prompts', () => {
    assert.equal(bare('Which GitHub repo should Masna work on? owner/name (Enter to skip): '), 'Which GitHub repo should Masna work on? owner/name (Enter to skip)');
    assert.equal(bare('Stack the agents and tests run in [node]: '), 'Stack the agents and tests run in');
  });
});
