// `masna github-app create`: makes the factory's own GitHub App with GitHub's
// manifest flow, so nobody fills in the App form by hand.
//
// The factory serves a one-page form on 127.0.0.1 that posts a manifest to GitHub.
// The person names the App and presses Create on github.com; GitHub sends them back
// to the factory with a one-time code, which the factory trades for the App's id and
// private key. The key goes into a 0600 file under the factory home, never into
// masna.yml. The App is installable on any account, so one App serves the person's
// own repos and every organisation they install it on.

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { GitHubAppConfig } from '../config.ts';
import type { FetchFn } from './github.ts';

/** What the factory needs on every repo: read code and CI, push masna/* branches, open and merge PRs, comment, post its check. */
export const APP_PERMISSIONS = {
  checks: 'write',
  statuses: 'write',
  contents: 'write',
  pull_requests: 'write',
  actions: 'write',
  administration: 'read',
  members: 'read',
  metadata: 'read',
  // A manual step you approved may be a workflow file.
  workflows: 'write',
} as const;

export const APP_EVENTS = ['pull_request', 'pull_request_review', 'check_run', 'check_suite', 'status', 'push', 'merge_group'];

export interface ManifestOptions {
  name: string;
  /** Where GitHub sends the person back with the code. */
  redirectUrl: string;
  /** The factory's public URL; without one there is no webhook and the factory polls. */
  publicUrl?: string;
}

export function appManifest(o: ManifestOptions): Record<string, unknown> {
  const hooks = o.publicUrl
    ? { hook_attributes: { url: `${o.publicUrl.replace(/\/+$/, '')}/webhook/github`, active: true }, default_events: APP_EVENTS }
    : { hook_attributes: { url: 'https://example.com/masna-polls', active: false } };
  return {
    name: o.name,
    url: 'https://github.com/apps',
    description: 'Masna: reads pull requests, pushes masna/* branches, opens and merges pull requests, and posts its masna/gate check.',
    // Public only means other accounts may install it: you can then use it on your own repos and on any organisation you belong to.
    // It does nothing without the private key, which stays on this machine.
    public: true,
    redirect_url: o.redirectUrl,
    default_permissions: APP_PERMISSIONS,
    ...hooks,
  };
}

/** github.com (or GitHub Enterprise Server) web address for an API URL. */
export function webUrl(apiUrl: string): string {
  const a = apiUrl.replace(/\/+$/, '');
  return a === 'https://api.github.com' ? 'https://github.com' : a.replace(/\/api\/v3$/, '');
}

/** The GitHub page that creates an App from a manifest, for a person or an organisation. */
export function newAppUrl(apiUrl: string, state: string, org?: string): string {
  const base = webUrl(apiUrl);
  const where = org ? `/organizations/${encodeURIComponent(org)}/settings/apps/new` : '/settings/apps/new';
  return `${base}${where}?state=${encodeURIComponent(state)}`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The App's settings page on GitHub (its name, logo and permissions). */
export function appSettingsUrl(apiUrl: string, a: Pick<GitHubAppConfig, 'slug' | 'owner' | 'orgOwned'>): string {
  return `${webUrl(apiUrl)}/${a.orgOwned && a.owner ? `organizations/${a.owner}/` : ''}settings/apps/${a.slug}`;
}

/** The page that hands the manifest to GitHub. It submits itself; the button is there if scripts are off. */
export function startPage(action: string, manifest: Record<string, unknown>): string {
  return `<!doctype html><meta charset="utf-8"><title>Create Masna's GitHub App</title>
<body style="font:16px system-ui;max-width:560px;margin:60px auto;padding:0 16px">
<h1 style="font-size:24px">Create Masna's GitHub App</h1>
<p>GitHub will ask you to confirm the App's name, then send you back here. Nothing is installed yet.</p>
<form id="f" method="post" action="${esc(action)}"><input type="hidden" name="manifest" value="${esc(JSON.stringify(manifest))}">
<button style="font:inherit;padding:10px 18px">Continue to GitHub</button></form>
<script>document.getElementById('f').submit()</script>`;
}

export function donePage(o: { slug: string; installUrl: string; back?: string; settingsUrl?: string; logoUrl?: string }): string {
  return `<!doctype html><meta charset="utf-8"><title>GitHub App created</title>
<body style="font:16px system-ui;max-width:560px;margin:60px auto;padding:0 16px">
<h1 style="font-size:24px">${esc(o.slug)} is ready</h1>
<p>Last step: install it on your account and on each organisation whose repos Masna works on. Pick only the repos you want.</p>
<p><a href="${esc(o.installUrl)}" style="font-size:18px">Install ${esc(o.slug)} →</a></p>
${o.settingsUrl ? `<p>Optional: give the bot Masna's picture${o.logoUrl ? ` (<a href="${esc(o.logoUrl)}" download="masna-bot.png">download it</a>)` : ''}. Upload it under <em>Display information</em> on <a href="${esc(o.settingsUrl)}">the App's settings page</a>, with the badge background #14171c.</p>` : ''}
<p style="color:#666">${o.back ? `Then go <a href="${esc(o.back)}">back to the dashboard</a>. ` : 'You can close this tab when you\'re done. '}Masna uses the App from now on.</p>`;
}

export interface Conversion {
  id: number;
  slug: string;
  pem: string;
  htmlUrl: string;
  owner: string;
  orgOwned: boolean;
  webhookSecret: string | null;
}

/** Trades the one-time code GitHub sent back for the App's id and private key (no sign-in needed; the code is the proof). */
export async function convertCode(apiUrl: string, code: string, fetchFn: FetchFn = fetch): Promise<Conversion> {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(code)) throw new Error('GitHub sent back an invalid code');
  const res = await fetchFn(`${apiUrl.replace(/\/+$/, '')}/app-manifests/${code}/conversions`, {
    method: 'POST',
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'masna' },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} creating the App: ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as any;
  if (!j.id || !j.slug || typeof j.pem !== 'string') throw new Error('GitHub\'s answer had no App id, slug or key');
  return { id: Number(j.id), slug: String(j.slug), pem: j.pem, htmlUrl: String(j.html_url ?? ''), owner: String(j.owner?.login ?? ''), orgOwned: j.owner?.type === 'Organization', webhookSecret: j.webhook_secret ?? null };
}

/** Writes the key (0600) and returns the github_app block for masna.yml. */
export function saveApp(home: string, c: Conversion): GitHubAppConfig {
  const dir = path.join(home, 'github-app');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyFile = path.join('github-app', `${c.slug}.pem`);
  fs.writeFileSync(path.join(home, keyFile), c.pem, { mode: 0o600 });
  fs.chmodSync(path.join(home, keyFile), 0o600);
  if (c.webhookSecret) fs.writeFileSync(path.join(dir, `${c.slug}.webhook-secret`), c.webhookSecret, { mode: 0o600 });
  return { appId: c.id, slug: c.slug, keyFile, ...(c.owner ? { owner: c.owner } : {}), ...(c.orgOwned ? { orgOwned: true } : {}), ...(c.htmlUrl ? { htmlUrl: c.htmlUrl } : {}) };
}

/**
 * The two halves of the manifest flow, kept between them by a one-time state value.
 * `masna github-app create` and the dashboard both use it.
 */
export class ManifestFlow {
  private readonly pending = new Map<string, { org?: string; until: number }>();
  private readonly o: { apiUrl: string; home: string; publicUrl?: string; fetchFn?: FetchFn; now?: () => number };

  constructor(o: { apiUrl: string; home: string; publicUrl?: string; fetchFn?: FetchFn; now?: () => number }) {
    this.o = o;
  }

  private now(): number {
    return this.o.now ? this.o.now() : Date.now();
  }

  /** The name to offer for a new App on this GitHub (see suggestAppName). */
  suggestName(owner?: string | null): Promise<string> {
    return suggestAppName({ apiUrl: this.o.apiUrl, owner, fetchFn: this.o.fetchFn });
  }

  /** The page that sends the manifest to GitHub. `redirectUrl` is where GitHub sends the person back. */
  start(o: { name: string; redirectUrl: string; org?: string }): string {
    for (const [k, v] of this.pending) if (v.until < this.now()) this.pending.delete(k);
    const state = crypto.randomBytes(16).toString('hex');
    this.pending.set(state, { org: o.org, until: this.now() + 30 * 60_000 });
    const manifest = appManifest({ name: o.name, redirectUrl: o.redirectUrl, publicUrl: this.o.publicUrl });
    return startPage(newAppUrl(this.o.apiUrl, state, o.org), manifest);
  }

  /** Trades GitHub's code for the App and saves its key; refuses a state this flow did not start (once only). */
  async finish(state: string | null, code: string | null): Promise<{ app: GitHubAppConfig; installUrl: string }> {
    const p = state ? this.pending.get(state) : undefined;
    if (!state || !p || p.until < this.now()) throw new StateError('This link is not from a setup started here, or it expired. Start again.');
    this.pending.delete(state);
    const c = await convertCode(this.o.apiUrl, code ?? '', this.o.fetchFn);
    return { app: saveApp(this.o.home, c), installUrl: `${webUrl(this.o.apiUrl)}/apps/${c.slug}/installations/new` };
  }
}

export class StateError extends Error {}

/** A name GitHub will accept and that is unlikely to be taken. */
export const defaultAppName = () => `masna-${crypto.randomBytes(3).toString('hex')}`;

/**
 * The name to offer for a new App: masna-<owner>, where the owner is the organisation it is for or your
 * GitHub login, so the bot reads as yours. App names are unique across GitHub, so when that one is taken
 * (or the check cannot be made) it falls back to a random masna-xxxxxx.
 */
export async function suggestAppName(o: { apiUrl: string; owner?: string | null; fetchFn?: FetchFn }): Promise<string> {
  const owner = o.owner?.toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (!owner) return defaultAppName();
  const name = `masna-${owner}`.slice(0, 34).replace(/-+$/, '');
  try {
    const r = await (o.fetchFn ?? fetch)(`${o.apiUrl.replace(/\/+$/, '')}/apps/${name}`, { headers: { Accept: 'application/vnd.github+json' } });
    if (r.status === 404) return name;
  } catch {
    // offline or blocked: a random name never clashes
  }
  return defaultAppName();
}

export interface SetupFlow {
  /** The local address to open in a browser. */
  url: string;
  /** Resolves when GitHub has sent the person back and the App is saved. */
  done: Promise<{ app: GitHubAppConfig; installUrl: string }>;
  close(): void;
}

/** Serves the flow on 127.0.0.1 until GitHub sends the person back, or the timeout passes. */
export async function runSetupFlow(o: {
  apiUrl: string;
  home: string;
  name: string;
  org?: string;
  publicUrl?: string;
  timeoutMs?: number;
  fetchFn?: FetchFn;
  port?: number;
  /** Where to listen (default 127.0.0.1). Masna's Docker image uses 0.0.0.0 and publishes the port on the host's 127.0.0.1. */
  bindHost?: string;
}): Promise<SetupFlow> {
  const flow = new ManifestFlow({ apiUrl: o.apiUrl, home: o.home, publicUrl: o.publicUrl, fetchFn: o.fetchFn });
  let resolve!: (v: { app: GitHubAppConfig; installUrl: string }) => void;
  let reject!: (e: Error) => void;
  const done = new Promise<{ app: GitHubAppConfig; installUrl: string }>((res, rej) => ((resolve = res), (reject = rej)));
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    const page = (code: number, body: string) => {
      res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      res.end(body);
    };
    if (req.method !== 'GET') return page(405, 'Method not allowed');
    if (u.pathname === '/') return page(200, flow.start({ name: o.name, redirectUrl: `http://127.0.0.1:${port}/callback`, org: o.org }));
    if (u.pathname === '/callback') {
      try {
        const r = await flow.finish(u.searchParams.get('state'), u.searchParams.get('code'));
        page(200, donePage({ slug: r.app.slug!, installUrl: r.installUrl, settingsUrl: appSettingsUrl(o.apiUrl, r.app) }));
        resolve(r);
      } catch (e) {
        if (e instanceof StateError) return page(400, esc(e.message));
        page(500, `Could not create the App: ${esc((e as Error).message)}`);
        reject(e as Error);
      }
      return;
    }
    page(404, 'Not found');
  });
  await new Promise<void>((r) => server.listen(o.port ?? 0, o.bindHost ?? '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const timer = setTimeout(() => reject(new Error('timed out waiting for GitHub (nothing was created on this machine)')), o.timeoutMs ?? 15 * 60_000);
  const close = () => {
    clearTimeout(timer);
    server.close();
  };
  done.then(close, close);
  return { url: `http://127.0.0.1:${port}/`, done, close };
}
