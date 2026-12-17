// GitHub App sign-in: a short-lived JWT signed with the App's private key, exchanged
// for an installation token per repo. The key comes from an env var (contents or a path).

import crypto from 'node:crypto';
import fs from 'node:fs';
import type { FetchFn } from './github.ts';

/** RS256 JWT for the App; valid from a minute ago (clock drift) for nine minutes. */
export function appJwt(appId: string, pem: string, now = Math.floor(Date.now() / 1000)): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: appId })}`;
  return `${head}.${crypto.sign('RSA-SHA256', Buffer.from(head), pem).toString('base64url')}`;
}

/** An env value starting with -----BEGIN is the key itself; anything else is a path to it. */
export function readPem(value: string): string {
  return value.trimStart().startsWith('-----BEGIN') ? value : fs.readFileSync(value, 'utf8');
}

const HEADERS = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'software-factory' };

export class AppTokens {
  private o: { apiUrl: string; appId: string; pem: string; fetch: FetchFn; now: () => number };
  private cache = new Map<string, { token: string; expires: number }>();
  private slugCache: string | null = null;

  constructor(o: { apiUrl: string; appId: string; pem: string; fetch?: FetchFn; now?: () => number }) {
    this.o = { ...o, apiUrl: o.apiUrl.replace(/\/+$/, ''), fetch: o.fetch ?? fetch, now: o.now ?? Date.now };
  }

  private async asApp(method: string, path: string): Promise<any> {
    const res = await this.o.fetch(`${this.o.apiUrl}${path}`, {
      method,
      headers: { ...HEADERS, Authorization: `Bearer ${appJwt(this.o.appId, this.o.pem, Math.floor(this.o.now() / 1000))}` },
    });
    if (!res.ok) throw new Error(`GitHub App ${res.status} ${method} ${path}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }

  /** Installation token for the repo, cached until five minutes before it expires. */
  async token(repo: string): Promise<string> {
    const hit = this.cache.get(repo);
    if (hit && this.o.now() < hit.expires - 5 * 60_000) return hit.token;
    let inst: { id: number };
    try {
      inst = await this.asApp('GET', `/repos/${repo}/installation`);
    } catch (e) {
      if (!/ 404 /.test((e as Error).message)) throw e;
      throw new Error(`the factory's GitHub App is not installed on ${repo}: install it from ${await this.installUrl()}`);
    }
    const t = await this.asApp('POST', `/app/installations/${inst.id}/access_tokens`);
    this.cache.set(repo, { token: t.token, expires: Date.parse(t.expires_at) });
    return t.token;
  }

  /** The permissions the App's installation on this repo was granted (e.g. { actions: 'write' }). */
  async permissions(repo: string): Promise<Record<string, string>> {
    return (await this.asApp('GET', `/repos/${repo}/installation`)).permissions ?? {};
  }

  async slug(): Promise<string> {
    return (this.slugCache ??= (await this.asApp('GET', '/app')).slug);
  }

  /** Where a person installs the App on a repo, a personal account or an organisation. */
  async installUrl(): Promise<string> {
    const web = this.o.apiUrl === 'https://api.github.com' ? 'https://github.com' : this.o.apiUrl.replace(/\/api\/v3$/, '');
    return `${web}/apps/${await this.slug()}/installations/new`;
  }

  private authorCache: { name: string; email: string } | null = null;

  /** The App's bot user as a git author, so its commits show the bot on GitHub. */
  async botAuthor(): Promise<{ name: string; email: string }> {
    if (this.authorCache) return this.authorCache;
    const name = `${await this.slug()}[bot]`;
    const res = await this.o.fetch(`${this.o.apiUrl}/users/${encodeURIComponent(name)}`, { headers: HEADERS });
    if (!res.ok) throw new Error(`GitHub ${res.status} looking up ${name}: ${(await res.text()).slice(0, 200)}`);
    const id = ((await res.json()) as { id: number }).id;
    return (this.authorCache = { name, email: `${id}+${name}@users.noreply.github.com` });
  }
}
