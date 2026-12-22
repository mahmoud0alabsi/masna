import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_LINEAR_STATES, type FactoryConfig } from '../src/config.ts';
import { realExec } from '../src/agents/runner.ts';
import { buildStep, elapsed, progressLine, terminalProgress, type Progress } from '../src/progress.ts';
import { setupChecks, type MachineProbe } from '../src/setup/checks.ts';
import { trackedProbes } from '../src/setup/probe.ts';
import { project } from './helpers.ts';

const tty = () => {
  const out: string[] = [];
  return { out, stream: { isTTY: true, columns: 60, write: (s: string) => out.push(s) } };
};

describe('progress in the terminal', () => {
  it('shows the step and how long it has taken, then clears the line', async () => {
    let t = 0;
    const { out, stream } = tty();
    const p = terminalProgress(stream, { now: () => t, intervalMs: 5, color: false });
    p.step('Checking that Docker is running');
    assert.match(out.at(-1)!, /^\r\x1b\[2K⠋ Checking that Docker is running…$/);
    t = 4200;
    await new Promise((r) => setTimeout(r, 20));
    assert.match(out.at(-1)!, /Checking that Docker is running… 4s$/);
    p.done();
    assert.equal(out.at(-1), '\r\x1b[2K', 'the line is wiped before results print');
    const n = out.length;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(out.length, n, 'nothing is drawn after done()');
  });

  it('colours the spinner when the terminal shows colour, and only the spinner', () => {
    const { out, stream } = tty();
    const p = terminalProgress(stream, { color: true });
    p.step('Checking Docker');
    p.done();
    assert.match(out[0], /^\r\x1b\[2K\x1b\[36m⠋\x1b\[39m Checking Docker…$/);
  });

  it('track() clears the line even when the work fails', async () => {
    const { out, stream } = tty();
    const p = terminalProgress(stream);
    await assert.rejects(p.track('Reading the policy', async () => { throw new Error('404'); }), /404/);
    assert.equal(out.at(-1), '\r\x1b[2K');
  });

  it('writes nothing when stderr is not a terminal (pipes, CI, agents)', async () => {
    const out: string[] = [];
    const p = terminalProgress({ isTTY: false, write: (s: string) => out.push(s) });
    assert.equal(await p.track('Checking', Promise.resolve(7)), 7);
    p.step('x');
    p.done();
    assert.deepEqual(out, []);
  });

  it('formats time and never wraps the line', () => {
    assert.equal(elapsed(800), '');
    assert.equal(elapsed(4_200), '4s');
    assert.equal(elapsed(65_000), '1m 05s');
    const line = progressLine(0, 'Checking branch protection on someone/a-very-long-repository-name-indeed', 0, 40);
    assert.ok(line.length <= 39, line);
    assert.ok(line.endsWith('…'));
  });

  it('reads the current step from docker build output', () => {
    assert.equal(buildStep('#1 [internal] load build definition\n#6 [2/5] RUN apt-get update   \n'), '[2/5] RUN apt-get update');
    assert.equal(buildStep('#9 [stage-0 4/5] RUN npm i -g @anthropic-ai/claude-code\n#9 12.3 added 3 packages'), '[stage-0 4/5] RUN npm i -g @anthropic-ai/claude-code');
    assert.equal(buildStep('Step 3/6 : RUN npm ci'), '[3/6] RUN npm ci');
    assert.equal(buildStep('#9 12.3 added 3 packages'), null);
  });

  it('commands can watch a process\'s output as it arrives', { skip: process.platform === 'win32' }, async () => {
    const seen: string[] = [];
    const r = await realExec('sh', ['-c', 'echo one; echo two >&2'], { onOutput: (c) => seen.push(c) });
    assert.equal(r.code, 0);
    assert.match(seen.join(''), /one/);
    assert.match(seen.join(''), /two/);
  });
});

describe('masna doctor progress', () => {
  it('names each slow check while it runs and asks Docker only once', async () => {
    const steps: string[] = [];
    let dockerCalls = 0;
    const rec: Progress = {
      step: (l) => steps.push(l),
      done: () => {},
      track: async (l, w) => {
        steps.push(l);
        return typeof w === 'function' ? w() : w;
      },
    };
    const machine: MachineProbe = {
      nodeVersion: '24.1.0',
      has: async () => true,
      dockerUp: async () => (dockerCalls++, true),
      configExists: true,
      envFileText: null,
      appConfigured: true,
      actor: 'me@x',
      dashboard: { ok: true, message: 'dashboard built' },
    };
    const doctor = {
      testCommand: async () => 'npm test',
      installCommand: async () => 'npm ci',
      dockerUp: async () => (dockerCalls++, true),
      imagePresent: async () => true,
      branchProtected: async () => true,
      boardColumns: async () => [], linearStates: async () => Object.values(DEFAULT_LINEAR_STATES),
      access: () => ({ via: 'app', token: async () => 'tok', source: () => 'app', author: async () => ({ name: 'b', email: 'b@x' }) }) as never,
    };
    const t = trackedProbes(machine, doctor, rec);
    const cfg: FactoryConfig = { home: '/tmp/masna-home', deployment: 'individual', projects: [project('web', { pipeline: true })] };
    const checks = await setupChecks(cfg, { CLAUDE_CODE_OAUTH_TOKEN: 'z' }, t.machine, t.doctor, 'me@x');
    assert.ok(checks.some((c) => c.id === 'branch-protection' && c.status === 'ok'), 'the checks still work through the tracked probes');
    assert.equal(dockerCalls, 1, 'Docker is asked once, not once per check');
    for (const want of [/^Looking for git$/, /^Checking that Docker is running$/, /^Looking for the agent image /, /^Signing in to GitHub for /, /^Checking branch protection on /, /^Reading the policy of /]) {
      assert.ok(steps.some((s) => want.test(s)), `no step matching ${want} in ${JSON.stringify(steps)}`);
    }
  });
});
