// Local git "host": judges a branch in a local clone, before any PR exists.
// Lets developers and agents see the gate's verdict pre-push. CI
// has not run locally, so the caller says what to assume (default: green,
// i.e. "what would the gate decide once CI passes").

import { execFileSync } from 'node:child_process';
import type { ChangedFile, ChecksState, PullRequestFacts, Review } from '../types.ts';
import type { GitHost, PullRequestSummary } from './host.ts';

export class LocalGitHost implements GitHost {
  private dir: string;
  private base: string;
  private head: string;
  private assumeChecks: ChecksState;

  constructor(opts: { dir: string; base: string; head: string; assumeChecks?: ChecksState }) {
    this.dir = opts.dir;
    this.base = opts.base;
    this.head = opts.head;
    this.assumeChecks = opts.assumeChecks ?? 'success';
  }

  private git(...args: string[]): string {
    return execFileSync('git', ['-C', this.dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  }

  async getDefaultBranch(): Promise<string> {
    return this.base;
  }

  async getPullRequest(): Promise<PullRequestFacts> {
    const range = `${this.base}...${this.head}`;
    const files: ChangedFile[] = [];
    // -z output: "adds\tdels\tpath\0" or, for renames, "adds\tdels\t\0old\0new\0".
    const parts = this.git('diff', '--numstat', '-z', '-M', range).split('\0');
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p) continue;
      const [a, d, path] = p.split('\t');
      const additions = a === '-' ? 0 : Number(a);
      const deletions = d === '-' ? 0 : Number(d);
      if (path) files.push({ path, status: 'modified', additions, deletions });
      else {
        const previousPath = parts[++i];
        const newPath = parts[++i];
        files.push({ path: newPath, previousPath, status: 'renamed', additions, deletions });
      }
    }
    const headSha = this.git('rev-parse', this.head).trim();
    const baseSha = this.git('merge-base', this.base, this.head).trim();
    const title = this.git('log', '-1', '--format=%s', this.head).trim();
    const author = this.git('log', '-1', '--format=%an', this.head).trim();
    return {
      host: 'local',
      repo: this.dir,
      number: 0,
      url: `local:${this.head}`,
      title,
      author,
      authorIsBot: false,
      isDraft: false,
      state: 'open',
      baseRef: this.base,
      baseSha,
      headSha,
      createdAt: new Date().toISOString(),
      labels: [],
      files,
      additions: files.reduce((s, f) => s + f.additions, 0),
      deletions: files.reduce((s, f) => s + f.deletions, 0),
      checks: this.assumeChecks,
    };
  }

  async getDiff(_n: number, maxBytes: number): Promise<{ diff: string; truncated: boolean }> {
    const text = this.git('diff', '-M', `${this.base}...${this.head}`);
    const truncated = Buffer.byteLength(text) > maxBytes;
    return { diff: truncated ? Buffer.from(text).subarray(0, maxBytes).toString() : text, truncated };
  }

  async readFile(ref: string, path: string): Promise<string | null> {
    try {
      return execFileSync('git', ['-C', this.dir, 'show', `${ref}:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  }

  async listPullRequests(): Promise<PullRequestSummary[]> {
    return [];
  }

  async getReviews(): Promise<Review[]> {
    return [];
  }
}
