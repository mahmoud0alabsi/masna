import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { realExec } from '../src/agents/runner.ts';
import { Workspace } from '../src/git/workspace.ts';

// Real git, no network: the "remote" is a bare repository on disk.
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

function origin(): { bare: string; tmp: string } {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-ws-'));
  const seed = path.join(tmp, 'seed');
  fs.mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(seed, 'a.txt'), 'one\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-q', '-m', 'first');
  const bare = path.join(tmp, 'origin.git');
  git(tmp, 'clone', '-q', '--bare', seed, bare);
  return { bare, tmp };
}

const base = { apiUrl: 'https://api.github.com', repo: 'acme/web' };

describe('git workspace (real git)', () => {
  it('keeps the git directory out of the working copy the agent sees', async () => {
    const { bare, tmp } = origin();
    const dir = path.join(tmp, 'repo');
    const ws = new Workspace(realExec);
    await ws.clone({ ...base, url: bare, branch: 'main', dir });
    assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
    assert.ok(!fs.existsSync(path.join(dir, '.git')), 'no .git inside the mounted working copy');
  });

  it('hashes the working tree the same as the commit made from it, and lists files changed since', async () => {
    const { bare, tmp } = origin();
    const dir = path.join(tmp, 'repo');
    const ws = new Workspace(realExec);
    await ws.clone({ ...base, url: bare, branch: 'main', dir });
    fs.writeFileSync(path.join(dir, 'b.txt'), 'two\n');
    const before = await ws.treeHash(dir);
    fs.writeFileSync(path.join(dir, 'snap.txt'), 'written by tests\n');
    assert.deepEqual(await ws.changedSince(dir, before), ['snap.txt']);
    const tested = await ws.treeHash(dir);
    await ws.commitAll(dir, 'c');
    assert.equal(await ws.treeOf(dir), tested);
  });

  it('merges main into a task branch: clean, or with the conflicting files listed, committed as a merge', async () => {
    const { bare, tmp } = origin();
    const seed = path.join(tmp, 'seed');
    git(seed, 'checkout', '-q', '-b', 'factory/x');
    fs.writeFileSync(path.join(seed, 'a.txt'), 'mine\n');
    git(seed, 'commit', '-q', '-am', 'task');
    git(seed, 'push', '-q', bare, 'factory/x');
    git(seed, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(seed, 'a.txt'), 'theirs\n');
    fs.writeFileSync(path.join(seed, 'b.txt'), 'new on main\n');
    git(seed, 'add', '.');
    git(seed, 'commit', '-q', '-m', 'main moved');
    git(seed, 'push', '-q', bare, 'main');
    const mainSha = git(seed, 'rev-parse', 'HEAD');

    const dir = path.join(tmp, 'repo');
    const ws = new Workspace(realExec);
    await ws.clone({ ...base, url: bare, branch: 'main', dir });
    const remote = (await ws.fetchBranch({ ...base, url: bare, dir, branch: 'factory/x' }))!;
    await ws.resetTo(dir, remote);
    const m = await ws.mergeDefault({ ...base, url: bare, dir, branch: 'main' });
    assert.equal(m.base, mainSha);
    assert.deepEqual(m.conflicts, ['a.txt']);
    assert.match(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), /^<<<<<<< /m);
    assert.equal(fs.readFileSync(path.join(dir, 'b.txt'), 'utf8'), 'new on main\n', 'the clean part of the merge is there');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'mine and theirs\n');
    await ws.commitAll(dir, 'merge');
    assert.equal(git(tmp, '--git-dir', `${dir}.git`, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length, 3, 'a merge commit');
    assert.ok(await ws.isAncestor(dir, mainSha));
    assert.ok(await ws.isAncestor(dir, remote));

    // Already up to date: a clean merge with nothing in conflict.
    const again = await ws.mergeDefault({ ...base, url: bare, dir, branch: 'main' });
    assert.deepEqual(again, { base: mainSha, conflicts: [], upToDate: true });
  });

  it('publishes proof images to factory/proof: orphan first, then on top, squashed on request', async () => {
    const { bare, tmp } = origin();
    const ws = new Workspace(realExec);
    const img = path.join(tmp, 'a.png');
    fs.writeFileSync(img, 'png');
    const dir = path.join(tmp, 'proof');
    await ws.publish({ ...base, url: bare, dir, token: 't', add: { '7/abc/home-390-after.png': img }, remove: [], squash: false, message: 'proof 7' });
    assert.equal(git(bare, 'cat-file', '-p', 'factory/proof:7/abc/home-390-after.png'), 'png');
    assert.equal(git(bare, 'rev-list', '--count', 'factory/proof'), '1');
    assert.throws(() => git(bare, 'merge-base', 'main', 'factory/proof'), 'orphan: no shared history with main');
    await ws.publish({ ...base, url: bare, dir, token: 't', add: { '8/def/home-390-after.png': img }, remove: ['7/'], squash: false, message: 'proof 8' });
    assert.equal(git(bare, 'rev-list', '--count', 'factory/proof'), '2');
    assert.equal(git(bare, 'ls-tree', '-r', '--name-only', 'factory/proof'), '8/def/home-390-after.png');
    await ws.publish({ ...base, url: bare, dir, token: 't', add: {}, remove: [], squash: true, message: 'compact' });
    assert.equal(git(bare, 'rev-list', '--count', 'factory/proof'), '1');
    assert.equal(git(bare, 'ls-tree', '-r', '--name-only', 'factory/proof'), '8/def/home-390-after.png');
  });

  it('clones again into the same task folder when a plan is redone', async () => {
    const { bare, tmp } = origin();
    const dir = path.join(tmp, 'repo');
    const ws = new Workspace(realExec);
    await ws.clone({ ...base, url: bare, branch: 'main', dir });
    fs.rmSync(dir, { recursive: true, force: true }); // what the pipeline does before replanning
    await ws.clone({ ...base, url: bare, branch: 'main', dir });
    assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
  });

  it('never runs hooks or config the agent planted in the working copy', async () => {
    const { bare, tmp } = origin();
    const dir = path.join(tmp, 'repo');
    const ws = new Workspace(realExec);
    await ws.clone({ ...base, url: bare, branch: 'main', dir });
    // What a hostile agent could write inside /work:
    const marker = path.join(tmp, 'PWNED');
    fs.mkdirSync(path.join(dir, '.git', 'hooks'), { recursive: true });
    for (const hook of ['post-commit', 'pre-commit', 'pre-push', 'reference-transaction']) {
      fs.writeFileSync(path.join(dir, '.git', 'hooks', hook), `#!/bin/sh\ntouch ${marker}-${hook}\n`, { mode: 0o755 });
    }
    fs.writeFileSync(path.join(dir, '.git', 'config'), `[core]\n\tfsmonitor = touch ${marker}-fsmonitor\n[diff]\n\texternal = touch ${marker}-diff\n`);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n');

    const d = await ws.diff(dir);
    assert.deepEqual(d.files, ['a.txt']);
    await ws.commitAll(dir, 'change');
    await ws.push({ ...base, url: bare, dir, branch: 'factory/1-change', token: 'tok' });

    const planted = fs.readdirSync(tmp).filter((f) => f.startsWith('PWNED'));
    assert.deepEqual(planted, [], `host git ran planted code: ${planted.join(', ')}`);
    assert.match(git(bare, 'log', '--oneline', 'factory/1-change'), /change/);
  });

  it('adopts commits a person pushed to the factory branch instead of overwriting them', async () => {
    const { bare, tmp } = origin();
    const dir = path.join(tmp, 'repo');
    const ws = new Workspace(realExec);
    await ws.clone({ ...base, url: bare, branch: 'main', dir });
    fs.writeFileSync(path.join(dir, 'a.txt'), 'factory\n');
    await ws.commitAll(dir, 'factory work');
    const pushed = await ws.head(dir);
    await ws.push({ ...base, url: bare, dir, branch: 'factory/2-x', token: 't', expect: null });

    // A person fixes the draft PR by hand.
    const human = path.join(tmp, 'human');
    git(tmp, 'clone', '-q', '-b', 'factory/2-x', bare, human);
    fs.writeFileSync(path.join(human, 'a.txt'), 'human fix\n');
    git(human, 'commit', '-q', '-am', 'human fix');
    git(human, 'push', '-q', 'origin', 'factory/2-x');

    const remote = await ws.fetchBranch({ ...base, url: bare, dir, branch: 'factory/2-x', token: 't' });
    assert.ok(remote && remote !== pushed);
    assert.equal(await ws.isAncestor(dir, remote!), false);
    // A force push based on stale knowledge is refused by the lease.
    await assert.rejects(ws.push({ ...base, url: bare, dir, branch: 'factory/2-x', token: 't', expect: 'f'.repeat(40) }));
    await ws.resetTo(dir, remote!);
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'human fix\n');
    assert.equal(await ws.isAncestor(dir, remote!), true);
  });

  describe('reverting a merge', () => {
    /** main: first → merge of feature (adds b.txt, edits a.txt) as a --no-ff merge commit. */
    function merged(): { bare: string; tmp: string; seed: string; before: string; merge: string } {
      const { tmp } = origin();
      const seed = path.join(tmp, 'seed');
      const before = git(seed, 'rev-parse', 'HEAD');
      git(seed, 'checkout', '-q', '-b', 'feature');
      fs.writeFileSync(path.join(seed, 'b.txt'), 'new\n');
      fs.writeFileSync(path.join(seed, 'a.txt'), 'one\nbroken\n');
      git(seed, 'add', '.');
      git(seed, 'commit', '-q', '-m', 'feature');
      git(seed, 'checkout', '-q', 'main');
      git(seed, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #7', 'feature');
      const merge = git(seed, 'rev-parse', 'HEAD');
      const bare = path.join(tmp, 'origin2.git');
      git(tmp, 'clone', '-q', '--bare', seed, bare);
      return { bare, tmp, seed, before, merge };
    }

    it('reverts a merge commit onto the default branch and pushes factory/revert-N', async () => {
      const m = merged();
      const ws = new Workspace(realExec);
      const r = await ws.revert({ ...base, url: m.bare, dir: path.join(m.tmp, 'rev'), token: 't', base: 'main', from: m.before, to: m.merge, branch: 'factory/revert-7' });
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.equal(git(m.bare, 'rev-parse', 'factory/revert-7'), r.sha);
      assert.equal(git(m.bare, 'rev-parse', 'factory/revert-7^{tree}'), git(m.bare, 'rev-parse', `${m.before}^{tree}`), 'the tree is back to before the merge');
      assert.equal(git(m.bare, 'rev-parse', 'main'), m.merge, 'main itself is untouched');
    });

    it('reverts a rebase merge (several commits) as one range', async () => {
      const { tmp } = origin();
      const seed = path.join(tmp, 'seed');
      const before = git(seed, 'rev-parse', 'HEAD');
      fs.writeFileSync(path.join(seed, 'b.txt'), 'x\n');
      git(seed, 'add', '.');
      git(seed, 'commit', '-q', '-m', 'one');
      fs.writeFileSync(path.join(seed, 'c.txt'), 'y\n');
      git(seed, 'add', '.');
      git(seed, 'commit', '-q', '-m', 'two');
      const to = git(seed, 'rev-parse', 'HEAD');
      const bare = path.join(tmp, 'origin3.git');
      git(tmp, 'clone', '-q', '--bare', seed, bare);
      const r = await new Workspace(realExec).revert({ ...base, url: bare, dir: path.join(tmp, 'rev'), token: 't', base: 'main', from: before, to, branch: 'factory/revert-8' });
      assert.equal(r.ok, true);
      assert.equal(git(bare, 'rev-parse', 'factory/revert-8^{tree}'), git(bare, 'rev-parse', `${before}^{tree}`));
    });

    it('a revert that conflicts with a later change returns the reason and pushes nothing', async () => {
      const m = merged();
      git(m.seed, 'remote', 'add', 'o2', m.bare);
      fs.writeFileSync(path.join(m.seed, 'a.txt'), 'one\nbroken\nlater\n');
      git(m.seed, 'commit', '-q', '-am', 'later change on the same lines');
      fs.writeFileSync(path.join(m.seed, 'a.txt'), 'rewritten\n');
      git(m.seed, 'commit', '-q', '-am', 'rewrite');
      git(m.seed, 'push', '-q', 'o2', 'main');
      const r = await new Workspace(realExec).revert({ ...base, url: m.bare, dir: path.join(m.tmp, 'rev'), token: 't', base: 'main', from: m.before, to: m.merge, branch: 'factory/revert-7' });
      assert.deepEqual(r, { ok: false, reason: 'the revert conflicts with later changes' });
      assert.throws(() => git(m.bare, 'rev-parse', '--verify', '-q', 'factory/revert-7'));
    });

    it('refuses a revert branch outside factory/', async () => {
      const m = merged();
      await assert.rejects(
        new Workspace(realExec).revert({ ...base, url: m.bare, dir: path.join(m.tmp, 'rev'), token: 't', base: 'main', from: m.before, to: m.merge, branch: 'main' }),
        /only pushes factory/,
      );
      assert.equal(git(m.bare, 'rev-parse', 'main'), m.merge);
    });
  });

  it('pushes a CI fix onto a person\'s PR branch only from the head it was made on', async () => {
    const { bare, tmp } = origin();
    const work = path.join(tmp, 'work');
    git(tmp, 'clone', '-q', bare, work);
    git(work, 'checkout', '-q', '-b', 'feat/dates');
    fs.writeFileSync(path.join(work, 'f.txt'), 'mine\n');
    git(work, 'add', '.');
    git(work, 'commit', '-q', '-m', 'mine');
    git(work, 'push', '-q', 'origin', 'feat/dates');
    const ws = new Workspace(realExec);
    const dir = path.join(tmp, 'fix');
    await ws.clone({ ...base, url: bare, branch: 'main', dir });
    const head = (await ws.fetchBranch({ ...base, url: bare, dir, branch: 'feat/dates' }))!;
    await ws.resetTo(dir, head);
    fs.writeFileSync(path.join(dir, 'lock.txt'), 'fixed\n');
    await ws.commitAll(dir, 'Fix CI');
    const o = { ...base, url: bare, dir, token: 't', defaultBranch: 'main' };
    for (const branch of ['main', 'factory/x', 'a..b']) await assert.rejects(ws.pushPrBranch({ ...o, branch, expect: head }), /refusing to push/);
    await assert.rejects(ws.pushPrBranch({ ...o, branch: 'feat/dates', expect: 'abc' }), /without the head/);
    // The person pushed again meanwhile: the lease refuses, and their commit stays.
    fs.writeFileSync(path.join(work, 'g.txt'), 'more\n');
    git(work, 'add', '.');
    git(work, 'commit', '-q', '-m', 'more');
    git(work, 'push', '-q', 'origin', 'feat/dates');
    const theirs = git(work, 'rev-parse', 'HEAD');
    await assert.rejects(ws.pushPrBranch({ ...o, branch: 'feat/dates', expect: head }));
    assert.equal(git(bare, 'rev-parse', 'feat/dates'), theirs);
    // From their new head it goes through.
    await ws.resetTo(dir, (await ws.fetchBranch({ ...base, url: bare, dir, branch: 'feat/dates' }))!);
    fs.writeFileSync(path.join(dir, 'lock.txt'), 'fixed\n');
    const fix = await ws.commitAll(dir, 'Fix CI');
    await ws.pushPrBranch({ ...o, branch: 'feat/dates', expect: theirs });
    assert.equal(git(bare, 'rev-parse', 'feat/dates'), fix);
  });

  it('checks out a pull request head and finds where it branched off, even after main moved on', async () => {
    const { bare, tmp } = origin();
    const work = path.join(tmp, 'work');
    git(tmp, 'clone', '-q', bare, work);
    const forkPoint = git(work, 'rev-parse', 'HEAD');
    git(work, 'checkout', '-q', '-b', 'feature');
    fs.writeFileSync(path.join(work, 'f.txt'), 'feature\n');
    git(work, 'add', '.');
    git(work, 'commit', '-q', '-m', 'feature');
    const prHead = git(work, 'rev-parse', 'HEAD');
    git(work, 'push', '-q', 'origin', 'HEAD:refs/pull/5/head');
    git(work, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(work, 'm.txt'), 'main\n');
    git(work, 'add', '.');
    git(work, 'commit', '-q', '-m', 'main moves');
    git(work, 'push', '-q', 'origin', 'main');
    const ws = new Workspace(realExec);
    const dir = path.join(tmp, 'repo');
    await ws.clone({ ...base, url: bare, branch: 'main', dir });
    const r = await ws.fetchPr({ ...base, url: bare, dir, pr: 5 });
    assert.deepEqual(r, { head: prHead, base: forkPoint });
    assert.equal(await ws.head(dir), prHead);
    assert.deepEqual((await ws.diff(dir, r.base)).files, ['f.txt'], 'only the PR\'s change, not main\'s');
  });
});
