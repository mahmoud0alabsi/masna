// Host-side git for a task's working copy.
//
// The agent's container mounts only the working tree. The git directory sits
// beside it (`<dir>.git`) and is never mounted, so nothing the agent writes can
// become a hook, a config entry or a credential redirect for the host's git.
// On top of that every host git call ignores hooks, fsmonitor, credential
// helpers and the user's global and system config. Tokens reach git through
// GIT_CONFIG_* environment variables, never argv and never a file.

import { BRANCH_PREFIX, PROOF_BRANCH } from '../names.ts';
import fs from 'node:fs';
import path from 'node:path';
import type { Exec } from '../agents/runner.ts';

/** Git remote URL for a repo, derived from the API URL (github.com or GitHub Enterprise). */
export function gitUrl(apiUrl: string, repo: string): string {
  const u = new URL(apiUrl);
  const host = u.hostname === 'api.github.com' ? 'github.com' : u.host;
  return `${u.protocol}//${host}/${repo}.git`;
}

function authEnv(token: string | undefined): Record<string, string> {
  if (!token) return {};
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}` };
}

/** Settings that stop any repository-, user- or system-level config from running code or redirecting credentials. */
const SAFE = [
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.fsmonitor=false',
  '-c', 'credential.helper=',
  '-c', 'protocol.ext.allow=never',
  '-c', 'user.name=Masna',
  '-c', 'user.email=masna@localhost',
  '-c', 'core.longpaths=true', // Windows: paths over 260 characters; no other system knows it
];
const SAFE_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };

interface Remote {
  apiUrl: string;
  repo: string;
  /** Overrides the URL derived from apiUrl/repo (tests use a local bare repository). */
  url?: string;
}
const urlOf = (r: Remote) => r.url ?? gitUrl(r.apiUrl, r.repo);

/** Deletes folders whole. Windows refuses for a moment while a virus scanner or indexer reads a file in them, so it tries again. */
const remove = async (...dirs: string[]): Promise<void> => {
  for (const dir of dirs) await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
};

export class Workspace {
  private exec: Exec;

  constructor(exec: Exec) {
    this.exec = exec;
  }

  static gitDir(dir: string): string {
    return `${dir.replace(/[\\/]+$/, '')}.git`;
  }

  private async run(dir: string | undefined, args: string[], env: Record<string, string> = {}, timeoutMs = 120_000) {
    const scoped = dir ? ['--git-dir', Workspace.gitDir(dir), '--work-tree', dir] : [];
    return this.exec('git', [...scoped, ...SAFE, ...args], { cwd: dir, env: { ...SAFE_ENV, ...env }, timeoutMs });
  }

  private async git(dir: string | undefined, args: string[], env: Record<string, string> = {}, timeoutMs = 120_000): Promise<string> {
    const r = await this.run(dir, args, env, timeoutMs);
    if (r.code !== 0) throw new Error(`git ${args.slice(0, 2).join(' ')} failed: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
    return r.stdout;
  }

  async clone(o: Remote & { branch: string; token?: string; dir: string }): Promise<void> {
    // Both folders belong to this one task; a redone plan starts from a fresh copy.
    await remove(o.dir, Workspace.gitDir(o.dir));
    await this.git(undefined, ['clone', '--depth', '50', '--separate-git-dir', Workspace.gitDir(o.dir), '--branch', o.branch, urlOf(o), o.dir], authEnv(o.token), 600_000);
    // The ".git" pointer file would tell the agent where the real git directory is; it does not need it.
    await remove(path.join(o.dir, '.git'));
  }

  /** Drops uncommitted edits (after read-only runs, where edits are not allowed). Keeps ignored files such as node_modules. */
  async reset(dir: string): Promise<void> {
    await this.git(dir, ['checkout', '--', '.']);
    await this.git(dir, ['clean', '-fd']);
  }

  /** Files changed against HEAD and the full patch (including new files). */
  /** Staged and unstaged changes against `base` (default HEAD; the proof passes the commit the task started from). */
  async diff(dir: string, base = 'HEAD', context?: number): Promise<{ files: string[]; patch: string }> {
    await this.git(dir, ['add', '-A']);
    const names = await this.git(dir, ['diff', '--no-ext-diff', '--cached', '--name-only', base]);
    const patch = await this.git(dir, ['diff', '--no-ext-diff', '--no-textconv', ...(context === undefined ? [] : [`-U${context}`]), '--cached', base]);
    return { files: names.split('\n').filter(Boolean), patch };
  }

  /** Commits everything; the author defaults to the generic factory name (the App's bot user when the factory has one). */
  async commitAll(dir: string, message: string, author?: { name: string; email: string }): Promise<string> {
    await this.git(dir, ['add', '-A']);
    const who = author ? ['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`] : [];
    await this.git(dir, [...who, 'commit', '--no-verify', '-q', '-m', message]);
    return this.head(dir);
  }

  /** The tree of the working copy as it is now (everything not ignored), without committing. */
  async treeHash(dir: string): Promise<string> {
    await this.git(dir, ['add', '-A']);
    return (await this.git(dir, ['write-tree'])).trim();
  }

  /** The tree a commit points at. */
  async treeOf(dir: string, rev = 'HEAD'): Promise<string> {
    return (await this.git(dir, ['rev-parse', `${rev}^{tree}`])).trim();
  }

  /** Files whose content differs between `tree` and the working copy now. */
  async changedSince(dir: string, tree: string): Promise<string[]> {
    await this.git(dir, ['add', '-A']);
    return (await this.git(dir, ['diff', '--no-ext-diff', '--cached', '--name-only', tree])).split('\n').filter(Boolean);
  }

  /** Puts paths back as they are in `tree`; a path the tree does not have is removed. */
  async restorePaths(dir: string, tree: string, paths: string[]): Promise<void> {
    for (const p of paths) {
      const had = (await this.run(dir, ['cat-file', '-e', `${tree}:${p}`])).code === 0;
      if (had) await this.git(dir, ['checkout', '-q', tree, '--', p]);
      else await this.git(dir, ['rm', '-q', '-f', '--ignore-unmatch', '--', p]);
      if (!had) fs.rmSync(path.join(dir, p), { force: true });
    }
  }

  async head(dir: string): Promise<string> {
    return (await this.git(dir, ['rev-parse', 'HEAD'])).trim();
  }

  /** The SHA of a branch on the remote, fetched into the local object store; null when the branch does not exist. */
  async fetchBranch(o: Remote & { dir: string; branch: string; token?: string }): Promise<string | null> {
    const ls = await this.git(o.dir, ['ls-remote', urlOf(o), `refs/heads/${o.branch}`], authEnv(o.token));
    const sha = ls.split(/\s/)[0];
    if (!sha) return null;
    await this.git(o.dir, ['fetch', '-q', '--depth', '50', urlOf(o), `+refs/heads/${o.branch}:refs/factory/remote`], authEnv(o.token), 300_000);
    return sha;
  }

  /**
   * Checks out a pull request's head (refs/pull/N/head, so PRs from forks work too) in a clone of the
   * default branch. Gives the head and the commit it branched from, which the review diffs against.
   */
  async fetchPr(o: Remote & { dir: string; pr: number; token?: string }): Promise<{ head: string; base: string }> {
    const main = await this.head(o.dir);
    await this.git(o.dir, ['fetch', '-q', '--depth', '50', urlOf(o), `+refs/pull/${o.pr}/head:refs/factory/pr`], authEnv(o.token), 300_000);
    const head = (await this.git(o.dir, ['rev-parse', 'refs/factory/pr'])).trim();
    const mb = await this.run(o.dir, ['merge-base', main, head]);
    await this.resetTo(o.dir, head);
    return { head, base: mb.code === 0 && mb.stdout.trim() ? mb.stdout.trim() : main };
  }

  /**
   * Merges the remote's `branch` (the default branch) into the checked-out branch, without committing.
   * Returns the merged-in commit and the files left in conflict (empty when the merge is clean).
   * A shallow clone is deepened until the two share history.
   */
  async mergeDefault(o: Remote & { dir: string; branch: string; token?: string }): Promise<{ base: string; conflicts: string[]; upToDate: boolean }> {
    await this.git(o.dir, ['fetch', '-q', '--depth', '50', urlOf(o), `+refs/heads/${o.branch}:refs/factory/base`], authEnv(o.token), 300_000);
    const base = (await this.git(o.dir, ['rev-parse', 'refs/factory/base'])).trim();
    if ((await this.run(o.dir, ['merge-base', 'HEAD', base])).code !== 0) {
      await this.git(o.dir, ['fetch', '-q', '--unshallow', urlOf(o), `+refs/heads/${o.branch}:refs/factory/base`], authEnv(o.token), 600_000);
    }
    if ((await this.run(o.dir, ['merge-base', '--is-ancestor', base, 'HEAD'])).code === 0) return { base, conflicts: [], upToDate: true };
    const r = await this.run(o.dir, ['-c', 'user.name=masna', '-c', 'user.email=masna@localhost', 'merge', '--no-ff', '--no-commit', base]);
    const conflicts = (await this.git(o.dir, ['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
    if (r.code !== 0 && !conflicts.length) throw new Error(`git merge failed: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
    return { base, conflicts, upToDate: false };
  }

  async isAncestor(dir: string, sha: string): Promise<boolean> {
    const r = await this.run(dir, ['merge-base', '--is-ancestor', sha, 'HEAD']);
    if (r.code === 0) return true;
    if (r.code === 1) return false;
    throw new Error(`git merge-base failed: ${r.stderr.trim().slice(0, 200)}`);
  }

  async resetTo(dir: string, sha: string): Promise<void> {
    await this.git(dir, ['reset', '-q', '--hard', sha]);
    await this.git(dir, ['clean', '-fd']);
  }

  /**
   * Undoes the commits `from..to` on top of `base` and pushes the result to `branch` (a masna/* branch).
   * One commit whose parent is `from` is reverted as one (with -m 1 when it is a merge commit);
   * a longer range (a rebase merge) is reverted commit by commit, newest first. `main` is never pushed.
   */
  async revert(o: Remote & { dir: string; token: string; base: string; from: string; to: string; branch: string }): Promise<{ ok: true; sha: string } | { ok: false; reason: string }> {
    if (!/^masna\/[A-Za-z0-9._\/-]+$/.test(o.branch) || o.branch.includes('..')) {
      throw new Error(`refusing to push "${o.branch}": Masna only pushes masna/* branches`);
    }
    await this.clone({ ...o, branch: o.base });
    for (const sha of [o.from, o.to]) {
      if ((await this.run(o.dir, ['cat-file', '-e', `${sha}^{commit}`])).code !== 0) {
        await this.git(o.dir, ['fetch', '-q', '--unshallow', urlOf(o), o.base], authEnv(o.token), 600_000);
        break;
      }
    }
    const parents = (await this.git(o.dir, ['rev-list', '--parents', '-n', '1', o.to])).trim().split(' ').slice(1);
    const args = parents[0] === o.from
      ? ['revert', '--no-edit', ...(parents.length > 1 ? ['-m', '1'] : []), o.to]
      : ['revert', '--no-edit', `${o.from}..${o.to}`];
    const r = await this.run(o.dir, args);
    if (r.code !== 0) {
      await this.run(o.dir, ['revert', '--abort']);
      return { ok: false, reason: 'the revert conflicts with later changes' };
    }
    // The branch is the factory's own; a retry after a crash may overwrite what an earlier attempt pushed.
    await this.push({ ...o, expect: undefined });
    return { ok: true, sha: await this.head(o.dir) };
  }

  /**
   * Adds and removes files on the masna/proof branch (an orphan branch that is never merged) and pushes it.
   * `squash` rewrites the branch to one commit of its current files, so old images leave its history.
   * The push goes through push()'s masna/* guard, with a lease on the branch as it was fetched.
   */
  async publish(o: Remote & { dir: string; token: string; add: Record<string, string>; remove: string[]; squash: boolean; message: string }): Promise<void> {
    const branch = PROOF_BRANCH;
    await remove(o.dir, Workspace.gitDir(o.dir));
    await fs.promises.mkdir(o.dir, { recursive: true });
    await this.git(o.dir, ['init', '-q']);
    const ls = await this.git(o.dir, ['ls-remote', urlOf(o), `refs/heads/${branch}`], authEnv(o.token));
    const remote = ls.split(/\s/)[0] || null;
    if (remote) {
      await this.git(o.dir, ['fetch', '-q', '--depth', '1', urlOf(o), `+refs/heads/${branch}:refs/masna/proof`], authEnv(o.token), 300_000);
      await this.git(o.dir, ['reset', '-q', '--hard', remote]);
    }
    for (const r of o.remove) {
      const rel = path.posix.normalize(r).replace(/\/+$/, '');
      if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`refusing to remove "${r}" from ${branch}`);
      fs.rmSync(path.join(o.dir, rel), { recursive: true, force: true });
    }
    for (const [to, from] of Object.entries(o.add)) {
      const rel = path.posix.normalize(to);
      if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`refusing to write "${to}" to ${branch}`);
      fs.mkdirSync(path.dirname(path.join(o.dir, rel)), { recursive: true });
      fs.copyFileSync(from, path.join(o.dir, rel));
    }
    await this.git(o.dir, ['add', '-A']);
    if (o.squash && remote) await this.git(o.dir, ['checkout', '-q', '--orphan', 'factory-proof-squashed']);
    const staged = (await this.run(o.dir, ['diff', '--cached', '--quiet', ...(remote && !o.squash ? ['HEAD'] : [])])).code !== 0;
    if (!staged && !(o.squash && remote)) return;
    await this.git(o.dir, ['commit', '-q', '--allow-empty', '-m', o.message]);
    await this.push({ ...o, branch, expect: remote });
  }

  /**
   * Pushes HEAD to a masna/* branch. Any other branch name is refused.
   * `expect` is the SHA the branch must still have (null: it must not exist yet), so a person's
   * commits pushed in between are never overwritten.
   */
  /**
   * Pushes a CI fix onto a person's PR branch (workflow fix_own_pr_ci). Never the default branch or a
   * masna/* branch, never without a lease on the head the fix was made on, and never a force.
   */
  async pushPrBranch(o: Remote & { dir: string; branch: string; token: string; expect: string; defaultBranch: string }): Promise<void> {
    if (!/^[A-Za-z0-9._\/-]+$/.test(o.branch) || o.branch.includes('..') || o.branch === o.defaultBranch || o.branch.startsWith(BRANCH_PREFIX)) {
      throw new Error(`refusing to push "${o.branch}" as a PR branch`);
    }
    if (!/^[0-9a-f]{40}$/.test(o.expect)) throw new Error('refusing to push a PR branch without the head it was made on');
    await this.git(o.dir, ['push', '-q', `--force-with-lease=refs/heads/${o.branch}:${o.expect}`, urlOf(o), `HEAD:refs/heads/${o.branch}`], authEnv(o.token), 300_000);
  }

  async push(o: Remote & { dir: string; branch: string; token: string; expect?: string | null }): Promise<void> {
    if (!/^masna\/[A-Za-z0-9._\/-]+$/.test(o.branch) || o.branch.includes('..')) {
      throw new Error(`refusing to push "${o.branch}": Masna only pushes masna/* branches`);
    }
    const lease = o.expect === undefined ? '--force' : `--force-with-lease=refs/heads/${o.branch}:${o.expect ?? ''}`;
    await this.git(o.dir, ['push', '-q', lease, urlOf(o), `HEAD:refs/heads/${o.branch}`], authEnv(o.token), 300_000);
  }
}
