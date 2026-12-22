import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { ProjectConfig } from '../src/config.ts';
import { PostgresDb, SqliteDb, type Db } from '../src/db.ts';
import type { GitHost, PullRequestSummary } from '../src/hosts/host.ts';
import type { ChangedFile, PullRequestFacts, Review } from '../src/types.ts';

export const examplePolicyText = fs.readFileSync(path.join(import.meta.dirname, '..', 'examples', 'policy.yml'), 'utf8');

export function file(p: string, additions = 5, deletions = 1, previousPath?: string): ChangedFile {
  return { path: p, previousPath, status: previousPath ? 'renamed' : 'modified', additions, deletions };
}

export function pr(files: ChangedFile[], over: Partial<PullRequestFacts> = {}): PullRequestFacts {
  return {
    host: 'github',
    repo: 'acme/web',
    number: 1,
    url: 'https://github.com/acme/web/pull/1',
    title: 'Change',
    author: 'dev',
    authorIsBot: false,
    isDraft: false,
    state: 'open',
    baseRef: 'main',
    baseSha: 'b'.repeat(40),
    headSha: 'a'.repeat(40),
    createdAt: '2026-12-01T00:00:00Z',
    labels: [],
    files,
    additions: files.reduce((s, f) => s + f.additions, 0),
    deletions: files.reduce((s, f) => s + f.deletions, 0),
    checks: 'success',
    ...over,
  };
}

/** In-memory GitHost for tests. */
export class FakeHost implements GitHost {
  prs = new Map<number, PullRequestFacts>();
  reviews = new Map<number, Review[]>();
  merged: PullRequestSummary[] = [];
  files = new Map<string, string>(); // `${ref}:${path}` -> content
  diffs = new Map<number, string>();
  defaultBranch = 'main';
  checks = new Map<string, { name: string; state: 'success' | 'failure' | 'pending' | 'neutral' }[]>();

  async listChecks(sha: string) {
    return this.checks.get(sha) ?? [];
  }

  async getDefaultBranch() {
    return this.defaultBranch;
  }
  async getPullRequest(n: number) {
    const p = this.prs.get(n);
    if (!p) throw new Error(`no PR ${n}`);
    return p;
  }
  async getDiff(n: number, maxBytes: number) {
    const d = this.diffs.get(n) ?? '';
    return { diff: d.slice(0, maxBytes), truncated: d.length > maxBytes };
  }
  async readFile(ref: string, p: string) {
    return this.files.get(`${ref}:${p}`) ?? null;
  }
  async listPullRequests(state: 'open' | 'merged', limit: number) {
    if (state === 'merged') return this.merged.slice(0, limit);
    return [...this.prs.values()]
      .filter((p) => p.state === 'open')
      .slice(0, limit)
      .map((p) => ({ number: p.number, title: p.title, state: p.state, headSha: p.headSha }));
  }
  async getReviews(n: number) {
    return this.reviews.get(n) ?? [];
  }
}

export const project = (id: string, over: Partial<ProjectConfig> = {}): ProjectConfig => ({
  id,
  host: 'github',
  repo: `acme/${id}`,
  apiUrl: 'https://api.github.com',
  tokenEnv: 'GITHUB_TOKEN',
  advisoryChannel: 'comment',
  policyPath: '.masna/policy.yml',
  mode: 'observe',
  ...over,
});

/** A real Postgres engine (PGlite, in-process) behind the same adapter the team deployment uses. */
export async function pgliteDb(): Promise<Db> {
  const pg = await PGlite.create();
  let lock: Promise<void> = Promise.resolve();
  return new PostgresDb({
    client: pg,
    begin: async () => {
      let release!: () => void;
      const prev = lock;
      lock = new Promise((r) => (release = r));
      await prev;
      await pg.query('BEGIN');
      return {
        q: pg,
        done: async (ok) => {
          try {
            await pg.query(ok ? 'COMMIT' : 'ROLLBACK');
          } finally {
            release();
          }
        },
      };
    },
    close: () => pg.close(),
  });
}

/** Both storage backends, so every ledger test runs on SQLite and on Postgres. */
export const BACKENDS: [string, () => Promise<Db>][] = [
  ['sqlite', async () => new SqliteDb(':memory:')],
  ['postgres', pgliteDb],
];
