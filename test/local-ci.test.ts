import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ACT_IMAGE, actDockerfile, LocalCi, localCiSummary, parseActOutput, pickJobs, pullRequestJobs, skipReason } from '../src/ci/local.ts';
import { realExec, type Exec } from '../src/agents/runner.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sf-lci-'));
const write = (dir: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};

const CI = `name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - run: npm ci
  mac:
    runs-on: macos-latest
    steps:
      - run: echo hi
  deploy:
    name: Deploy preview
    runs-on: ubuntu-latest
    steps:
      - run: deploy --token \${{ secrets.VERCEL_TOKEN }}
  reuse:
    uses: ./.github/workflows/other.yml
`;

describe('local CI: reading workflows', () => {
  it('lists the jobs a pull request runs, and leaves out other triggers and reusable workflows', () => {
    const d = tmp();
    write(d, '.github/workflows/ci.yml', CI);
    write(d, '.github/workflows/release.yml', 'on: { push: { tags: ["v*"] } }\njobs:\n  publish:\n    runs-on: ubuntu-latest\n    steps: [{ run: echo }]\n');
    write(d, '.github/workflows/broken.yml', 'on: [pull_request\n');
    const jobs = pullRequestJobs(d);
    assert.deepEqual(jobs.map((j) => [j.id, j.name, j.workflow]), [['check', 'check', 'ci.yml'], ['mac', 'mac', 'ci.yml'], ['deploy', 'Deploy preview', 'ci.yml']]);
    assert.deepEqual(pullRequestJobs(tmp()), [], 'no workflows folder');
  });

  it("picks the project's CI checks by name or id, matrix suffix included, or every job when none are listed", () => {
    const d = tmp();
    write(d, '.github/workflows/ci.yml', CI);
    const jobs = pullRequestJobs(d);
    assert.deepEqual(pickJobs(jobs, ['check (24)']).map((j) => j.id), ['check']);
    assert.deepEqual(pickJobs(jobs, ['Deploy preview']).map((j) => j.id), ['deploy']);
    assert.equal(pickJobs(jobs, []).length, 3);
  });

  it('skips jobs it cannot reproduce: macOS and Windows runners, and jobs that need secrets', () => {
    const d = tmp();
    write(d, '.github/workflows/ci.yml', CI);
    const [check, mac, deploy] = pullRequestJobs(d);
    assert.equal(skipReason(check), null);
    assert.match(skipReason(mac)!, /runs on macos-latest/);
    assert.match(skipReason(deploy)!, /needs secrets/);
    assert.equal(skipReason({ ...check, usesSecrets: false, runsOn: ['${{ matrix.os }}'] })?.includes('chosen at run time'), true);
  });
});

describe('local CI: act output', () => {
  it('reads the job result and the failed step from act --json', () => {
    const out = [
      JSON.stringify({ job: 'check', step: 'Main npm ci', msg: 'npm error code EUSAGE' }),
      JSON.stringify({ job: 'check', step: 'Main npm ci', msg: 'npm error Missing: date-fns@4.4.0 from lock file' }),
      JSON.stringify({ job: 'check', step: 'Main npm ci', stepResult: 'failure' }),
      JSON.stringify({ job: 'check', jobResult: 'failure' }),
    ].join('\n');
    const r = parseActOutput(out);
    assert.equal(r.ok, false);
    assert.equal(r.step, 'npm ci');
    assert.match(r.output, /Missing: date-fns/);
    assert.equal(parseActOutput(JSON.stringify({ jobResult: 'success' })).ok, true);
    assert.equal(parseActOutput('not json').ok, null);
  });

  it('says what ran, passed, failed and was skipped in one line for the PR', () => {
    assert.equal(
      localCiSummary({ jobs: [
        { id: 'a', name: 'check', workflow: 'ci.yml', ok: true, seconds: 12 },
        { id: 'b', name: 'lint', workflow: 'ci.yml', ok: false, step: 'npm run lint' },
        { id: 'c', name: 'mac', workflow: 'ci.yml', ok: null, skipped: 'it runs on macos-latest' },
      ] }),
      'Local CI (act): `check` passed in 12s, `lint` failed at "npm run lint", `mac` skipped (it runs on macos-latest).',
    );
    assert.equal(localCiSummary({ jobs: [], note: 'act is not installed' }), 'Local CI: not run (act is not installed).');
  });
});

describe('local CI: the act image', () => {
  it("builds act from its official release, pinned and checked against the release's checksum", () => {
    const d = actDockerfile();
    assert.match(d, /releases\/download\/v0\.2\.99\/act_Linux_\$A\.tar\.gz/);
    assert.match(d, /sha256sum -c -/);
    assert.match(d, /S=e7544abd0d74a06fd63a158a45c0f935c54a3f8759bf4c615034b1eb66d3a950/);
    assert.match(d, /ENTRYPOINT \["act"\]/);
  });

  it('builds the act image and pulls the runner image only when they are missing', async () => {
    const calls: string[] = [];
    const have = new Set(['runner']);
    const exec: Exec = async (cmd, args) => {
      calls.push(args.slice(0, 2).join(' '));
      if (args[0] === 'image') return { code: have.has(args[2]) ? 0 : 1, stdout: '', stderr: '', timedOut: false };
      return { code: 0, stdout: '', stderr: '', timedOut: false };
    };
    await new LocalCi(exec).ensureImage('runner', 60_000);
    assert.deepEqual(calls, ['image inspect', 'build -t', 'image inspect']);
  });
});

describe('local CI: running', () => {
  /** A git repo whose base commit has ci.yml, and whose working copy weakens it. */
  /** Like the factory's task workspace: <tmp>/repo with its git dir at <tmp>/repo.git, no repo/.git. */
  function separateRepo(): { dir: string; base: string } {
    const root = tmp();
    const dir = path.join(root, 'repo');
    const gitDir = `${dir}.git`;
    fs.mkdirSync(dir);
    const git = (...a: string[]) => execFileSync('git', ['--git-dir', gitDir, '--work-tree', dir, ...a], { encoding: 'utf8' }).trim();
    execFileSync('git', ['init', '-q', '--separate-git-dir', gitDir, dir]);
    write(dir, '.github/workflows/ci.yml', CI);
    write(dir, 'package.json', '{}');
    git('add', '.');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    fs.rmSync(path.join(dir, '.git'), { force: true });
    return { dir, base };
  }

  function repo(): { dir: string; base: string } {
    const dir = tmp();
    const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
    git('init', '-q');
    write(dir, '.github/workflows/ci.yml', CI);
    write(dir, 'package.json', '{}');
    git('add', '.');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    write(dir, '.github/workflows/ci.yml', 'on: pull_request\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps: [{ run: "true" }]\n');
    write(dir, 'src/new.ts', 'export const x = 1;\n');
    return { dir, base };
  }

  it('runs the workflow from the base commit, never the changed one, with no Docker socket and no secrets', async () => {
    const { dir, base } = repo();
    const calls: { cmd: string; args: string[]; cwd?: string; env?: Record<string, string> }[] = [];
    let seen = '';
    const exec: Exec = async (cmd, args, o = {}) => {
      calls.push({ cmd, args, cwd: o.cwd, env: o.env });
      if (cmd === 'docker' && args[0] === 'run') {
        const mount = args[args.indexOf(`-v`, args.indexOf('/var/run/docker.sock:/var/run/docker.sock')) + 1].replace(/:\/work$/, '');
        seen = fs.readFileSync(path.join(mount, '.github/workflows/ci.yml'), 'utf8');
        assert.ok(fs.existsSync(path.join(mount, 'src/new.ts')), 'the change is in the copy');
        return { code: 0, stdout: JSON.stringify({ jobResult: 'success' }), stderr: '', timedOut: false };
      }
      return realExec(cmd, args, o);
    };
    const work = path.join(tmp(), 'local-ci');
    const r = await new LocalCi(exec).run({ repo: dir, base, workdir: work, checks: [], image: 'img', timeoutMs: 600_000 });
    assert.equal(seen, CI, 'the base commit\'s workflow ran, not the weakened one');
    const act = calls.filter((c) => c.cmd === 'docker' && c.args[0] === 'run');
    assert.deepEqual(act.map((c) => c.args[c.args.indexOf('-j') + 1]), ['check'], 'only Linux jobs without secrets run');
    assert.ok(!calls.some((c) => c.cmd === 'act'), 'act is never run on this machine');
    for (const c of act) {
      assert.equal(c.args[c.args.indexOf(ACT_IMAGE) - 1].endsWith(':/root/.cache/act'), true, 'act runs from its own image');
      assert.deepEqual(c.args.filter((a) => a.includes('docker.sock')), ['/var/run/docker.sock:/var/run/docker.sock'], 'only the act container gets the socket');
      assert.deepEqual(c.args.slice(c.args.indexOf('--container-daemon-socket'), c.args.indexOf('--container-daemon-socket') + 2), ['--container-daemon-socket', '-']);
      assert.ok(!c.args.some((a) => a === '-s' || a.startsWith('--secret')), 'no secrets');
      assert.equal(c.env, undefined, 'no extra environment');
      assert.ok(c.args.includes('ubuntu-latest=img'));
    }
    assert.deepEqual(r.jobs.map((j) => [j.name, j.ok]), [['check', true], ['mac', null], ['Deploy preview', null]]);
  });

  it('reads the workflow files from a workspace cloned with a separate git dir (no repo/.git)', async () => {
    const { dir, base } = separateRepo();
    let ran = false;
    const exec: Exec = async (cmd, args, o = {}) => {
      if (cmd === 'docker' && args[0] === 'run') {
        ran = true;
        return { code: 0, stdout: JSON.stringify({ jobResult: 'success' }), stderr: '', timedOut: false };
      }
      return realExec(cmd, args, o);
    };
    const r = await new LocalCi(exec).run({ repo: dir, base, workdir: path.join(tmp(), 'w'), checks: ['check'], image: 'img', timeoutMs: 600_000 });
    assert.ok(ran, 'the check job ran');
    assert.deepEqual(r.jobs.map((j) => [j.name, j.ok]), [['check', true]]);
  });

  it('reports a failed job with its step, first error and log', async () => {
    const { dir, base } = repo();
    const exec: Exec = async (cmd, args, o = {}) =>
      cmd === 'docker' && args[0] === 'run'
        ? { code: 1, stdout: [JSON.stringify({ step: 'Main npm ci', msg: 'npm error Missing: date-fns@4.4.0 from lock file' }), JSON.stringify({ step: 'Main npm ci', stepResult: 'failure' }), JSON.stringify({ jobResult: 'failure' })].join('\n'), stderr: '', timedOut: false }
        : realExec(cmd, args, o);
    const r = await new LocalCi(exec).run({ repo: dir, base, workdir: path.join(tmp(), 'w'), checks: ['check'], image: 'img', timeoutMs: 600_000 });
    assert.equal(r.jobs.length, 1);
    assert.equal(r.jobs[0].ok, false);
    assert.equal(r.jobs[0].step, 'npm ci');
    assert.match(r.jobs[0].error!, /Missing: date-fns/);
    assert.match(r.jobs[0].log!, /date-fns/);
  });

  it('says so when no pull request job matches the CI checks', async () => {
    const { dir, base } = repo();
    const r = await new LocalCi(realExec).run({ repo: dir, base, workdir: path.join(tmp(), 'w'), checks: ['build'], image: 'img', timeoutMs: 60_000 });
    assert.match(r.note!, /no pull request job matches/);
  });

  // A real run, only where act and Docker are installed (it pulls the image the first time).
  it('runs a real workflow with act', { skip: !process.env.FACTORY_TEST_ACT ? 'set FACTORY_TEST_ACT=1 with Docker running' : false, timeout: 15 * 60_000 }, async () => {
    const dir = tmp();
    const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
    git('init', '-q');
    write(dir, '.github/workflows/ci.yml', 'on: pull_request\njobs:\n  ok:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: test -f hello.txt\n  bad:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - name: Needs a missing file\n        run: test -f missing.txt\n');
    write(dir, 'hello.txt', 'hi');
    git('add', '.');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
    const lc = new LocalCi(realExec);
    const image = process.env.FACTORY_LOCAL_CI_IMAGE || 'catthehacker/ubuntu:act-latest';
    await lc.ensureImage(image, 15 * 60_000);
    const r = await lc.run({ repo: dir, base: git('rev-parse', 'HEAD'), workdir: path.join(tmp(), 'w'), checks: [], image, timeoutMs: 10 * 60_000 });
    assert.deepEqual(r.jobs.map((j) => [j.id, j.ok]), [['ok', true], ['bad', false]]);
    assert.equal(r.jobs[1].step, 'Needs a missing file');
  });
});
