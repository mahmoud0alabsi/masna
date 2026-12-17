// Who the factory is on GitHub.
//
// With the factory's GitHub App set up (FACTORY_APP_ID and FACTORY_APP_PRIVATE_KEY,
// or the github_app block that `factory github-app create` writes to factory.yml),
// every GitHub call for every project goes through the App's installation on that
// repo: reading PRs, posting comments and checks, pushing factory/* branches,
// opening PRs and merging. Everything then shows up as <app>[bot], never as you.
// Without the App, each project's token env vars are used, as before.

import crypto from 'node:crypto';
import path from 'node:path';
import { AppTokens, readPem } from './github-app.ts';
import type { FetchFn } from './github.ts';
import type { FactoryConfig, ProjectConfig } from '../config.ts';

export const APP_ID_ENV = 'FACTORY_APP_ID';
export const APP_KEY_ENV = 'FACTORY_APP_PRIVATE_KEY';

type Env = Record<string, string | undefined>;

/** The App from factory.yml, as env defaults: an exported variable always wins. */
export function factoryAppEnv(cfg: Pick<FactoryConfig, 'home' | 'githubApp'>, env: Env): Env {
  const a = cfg.githubApp;
  if (!a) return {};
  const out: Env = {};
  if (!env[APP_ID_ENV]) out[APP_ID_ENV] = String(a.appId);
  if (!env[APP_KEY_ENV] && a.keyFile) out[APP_KEY_ENV] = path.resolve(cfg.home, a.keyFile);
  return out;
}

export function appConfigured(env: Env = process.env): boolean {
  return Boolean(env[APP_ID_ENV] && env[APP_KEY_ENV]);
}

const cache = new WeakMap<FetchFn, Map<string, AppTokens>>();

/** One AppTokens per App and API host, shared so installation tokens are reused until they near expiry. */
export function appTokens(apiUrl: string, env: Env = process.env, fetchFn: FetchFn = fetch, ids = { idEnv: APP_ID_ENV, keyEnv: APP_KEY_ENV }): AppTokens | null {
  const appId = env[ids.idEnv];
  const keyRef = env[ids.keyEnv];
  if (!appId || !keyRef) return null;
  const pem = readPem(keyRef);
  const api = apiUrl.replace(/\/+$/, '');
  const byFetch = cache.get(fetchFn) ?? new Map<string, AppTokens>();
  cache.set(fetchFn, byFetch);
  const key = `${api}|${appId}|${crypto.createHash('sha256').update(pem).digest('hex')}`;
  const t = byFetch.get(key) ?? new AppTokens({ apiUrl: api, appId, pem, fetch: fetchFn });
  byFetch.set(key, t);
  return t;
}

export type TokenKind = 'read' | 'write' | 'push';

export interface GitHubAccess {
  /** 'app' when the factory's App is set up; then every kind is the App's installation token. */
  via: 'app' | 'tokens';
  token(kind: TokenKind): Promise<string | undefined>;
  /** Plain words for doctor and errors: where this kind of token comes from. */
  source(kind: TokenKind): string;
  /** Commit author for the factory's commits: the App's bot user, or the generic factory name. */
  author(): Promise<{ name: string; email: string }>;
}

const GENERIC_AUTHOR = { name: 'Software Factory', email: 'factory@users.noreply.github.com' };

/** How the factory reaches GitHub for one project. */
export function githubAccess(p: ProjectConfig, env: Env = process.env, fetchFn: FetchFn = fetch): GitHubAccess {
  const app = appTokens(p.apiUrl, env, fetchFn);
  if (app) {
    return {
      via: 'app',
      token: () => app.token(p.repo),
      source: () => `the factory's GitHub App (${APP_ID_ENV})`,
      author: () => app.botAuthor(),
    };
  }
  const name = (kind: TokenKind) => (kind === 'read' ? p.tokenEnv : kind === 'write' ? p.writeTokenEnv : p.pushTokenEnv);
  return {
    via: 'tokens',
    token: async (kind) => {
      const n = name(kind);
      return n ? env[n] : undefined;
    },
    source: (kind) => name(kind) ?? `no ${kind} token`,
    author: async () => GENERIC_AUTHOR,
  };
}
