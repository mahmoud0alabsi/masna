// HTTP front door: GitHub webhook intake, the dashboard, and a small JSON API.
// Security model:
//  - Webhooks are accepted only with a valid HMAC signature (MASNA_WEBHOOK_SECRET).
//  - Dashboard: sessions are signed cookies (HttpOnly, SameSite=Strict). They
//    come from the password, or without one from a link signed with the key in
//    the Masna home (dashboard-key.ts). No password is allowed only on loopback,
//    where the Host header is also pinned to localhost to stop DNS-rebinding.
//  - Every state-changing request is a JSON POST to /api with a CSRF header and a same-origin check.
//  - Everything else under / is the dashboard app (a static Next.js export), GET and HEAD only.

import type { PlanReader } from './limits-live.ts';
import { MODEL_CHOICES } from './workflow/workflow.ts';
import { ModelCatalog } from './agents/catalog.ts';
import { ImageUpdater } from './agents/image-update.ts';
import { runningContainers } from './agents/running.ts';
import { realExec } from './agents/runner.ts';
import crypto from 'node:crypto';
import http from 'node:http';
import { promisify } from 'node:util';
import type { ServeSettings } from './config.ts';
import { SpendStore } from './cost/spend.ts';
import { buildReport } from './outcomes.ts';
import type { FactoryService } from './service.ts';
import { handleWebhook, verifySignature } from './webhook.ts';
import { Actions } from './api/actions.ts';
import type { SetupWork } from './api/setup-work.ts';
import { header, readBody, safeNext, sameOrigin } from './api/http.ts';
import { handleApi } from './api/routes.ts';
import { ChangeWatcher, serveEvents } from './api/events.ts';
import { legacyRedirect } from './api/legacy.ts';
import { watchSlow } from './api/slow.ts';
import { appRoutes } from './api/app-routes.ts';
import { initSeen } from './releases.ts';
import { VERSION } from './version.ts';
import { homeId } from './names.ts';
import { inContainer, inDesktopApp } from './container.ts';
import { signInTokenOk } from './dashboard-key.ts';
import type { ManifestFlow } from './hosts/app-setup.ts';
import { appOutDir, serveApp, serveProof } from './api/static.ts';
import { TaskStore } from './tasks/store.ts';
import type { SessionView } from './api/types.ts';
import type { ApiDeps } from './api/views.ts';

const SESSION_TTL_MS = 12 * 3600_000;
/** A sign-in by link lasts longer: it costs a command to get another. */
const LOCAL_SESSION_TTL_MS = 30 * 24 * 3600_000;
const LOGOUT_COOKIE = 'fs_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0';
/** Answer to a non-GET outside /api: most likely a form in a tab left open from the old dashboard. */
const MOVED = 'This page has moved, so nothing was changed. Reload to open the new dashboard.';
const LOOPBACK_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export interface ServerOptions extends ServeSettings {
  service: FactoryService;
  dbKind: 'sqlite' | 'postgres';
  secureCookies?: boolean;
  /** Individual mode: the email the dashboard approves plans as (MASNA_USER, else git user.email). */
  actor?: string;
  /** Where the built dashboard app lives (default dashboard/out, or MASNA_DASHBOARD_OUT). */
  dashboardOut?: string;
  /** Tests: the GitHub App manifest flow (default: one on the projects' GitHub). */
  appFlow?: ManifestFlow;
  /** Tests: the Get started card's work, without Docker. */
  setupWork?: SetupWork;
  /** Individual mode: asks Claude Code for the plan's figures while a page is open. */
  plan?: PlanReader;
  /** Without a password: the key in the Masna home that signs people in (`masna serve` always gives it). */
  localKey?: string;
}

/**
 * The session key a password gives. scrypt is slow on purpose: a stolen session cookie is signed with this
 * key, so guessing the password from it costs this much per guess. The salt is fixed because every replica
 * of a team deployment must reach the same key from the password alone.
 */
const SESSION_SALT = 'masna-session-v2';
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const scrypt = promisify(crypto.scrypt) as (password: string, salt: string, length: number, options: crypto.ScryptOptions) => Promise<Buffer>;

export function createServer(opts: ServerOptions): http.Server {
  const { service } = opts;
  const ledger = service.ledger;
  const spend = new SpendStore(ledger.db);
  initSeen(service.cfg.home, service.cfg.projects.length);
  const actions = new Actions({ service, actor: opts.actor ?? null, passwordSet: Boolean(opts.dashboardPassword), setup: opts.setupWork });
  const catalog = new ModelCatalog(realExec, service.cfg.home, console.error, MODEL_CHOICES['claude-code'].map((m) => m.id));
  const apiDeps: ApiDeps = { service, spend, plan: opts.plan, serve: { webhooks: Boolean(opts.webhookSecret), password: Boolean(opts.dashboardPassword) }, detected: (image, signIns) => catalog.get(image, signIns) };
  const updater = new ImageUpdater({ exec: realExec, cfg: () => service.cfg, busy: () => runningContainers().length > 0 });
  const update = () => void updater.tick().catch((e) => console.error(`agent tools: ${(e as Error).message}`));
  const watcher = new ChangeWatcher({ db: ledger.db });
  actions.onChange = () => void watcher.nudge();
  actions.setup.onChange = () => watcher.tell({ type: 'setup', project: null });
  const githubApp = appRoutes({ service, flow: opts.appFlow, secure: opts.secureCookies, onChange: () => void watcher.nudge() });
  // Session/CSRF key: derived from the password so every replica of a team deployment agrees;
  // from the local key otherwise, so a sign-in survives a restart.
  const localKey = opts.dashboardPassword ? undefined : opts.localKey;
  const key = opts.dashboardPassword
    ? crypto.scryptSync(opts.dashboardPassword, SESSION_SALT, 32, SCRYPT)
    : localKey
      ? crypto.createHmac('sha256', localKey).update(SESSION_SALT).digest()
      : crypto.randomBytes(32);
  const signInNeeded = Boolean(opts.dashboardPassword || localKey);
  const sessionMs = localKey ? LOCAL_SESSION_TTL_MS : SESSION_TTL_MS;
  const sign = (s: string) => crypto.createHmac('sha256', key).update(s).digest('base64url');

  const sessionOf = (req: http.IncomingMessage): string | null => {
    const m = /(?:^|;\s*)fs_session=([^;]+)/.exec(req.headers.cookie ?? '');
    if (!m) return null;
    const [exp, mac] = m[1].split('.');
    if (!exp || !mac || Number(exp) < Date.now()) return null;
    const good = Buffer.from(sign(`s:${exp}`));
    const got = Buffer.from(mac);
    return good.length === got.length && crypto.timingSafeEqual(good, got) ? m[1] : null;
  };
  const csrfFor = (session: string | null) => sign(`csrf:${session ?? 'anon'}`);
  // The right password is the one that gives the session key. One check at a time: each takes 32 MB and
  // a worker thread, so a burst of guesses must not take them all.
  let checking: Promise<unknown> = Promise.resolve();
  const passwordOk = async (given: string): Promise<boolean> => {
    const derived = checking.then(() => scrypt(given, SESSION_SALT, 32, SCRYPT));
    checking = derived.catch(() => {});
    if (crypto.timingSafeEqual(await derived, key)) return true;
    await new Promise((r) => setTimeout(r, 700)); // slow down guessing
    return false;
  };
  const newSessionCookie = (): string => {
    const exp = String(Date.now() + sessionMs);
    return `fs_session=${exp}.${sign(`s:${exp}`)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionMs / 1000}${opts.secureCookies ? '; Secure' : ''}`;
  };

  const answer = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const send = (status: number, body: string, type = 'text/html; charset=utf-8', extra: Record<string, string> = {}) => {
      res.writeHead(status, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        ...extra,
      });
      res.end(body);
    };
    const json = (status: number, v: unknown) => send(status, JSON.stringify(v, null, 2), 'application/json');
    const redirect = (to: string, extra: Record<string, string> = {}) => send(303, '', 'text/plain', { Location: to, ...extra });

    try {
      const url = new URL(req.url ?? '/', 'http://local');
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const method = req.method ?? 'GET';

      // --- Unauthenticated endpoints -------------------------------------------------
      if (path === '/healthz') {
        // The Mac app asks this to find a running Masna; a team's public address says less.
        const own = service.cfg.deployment === 'individual' ? { version: VERSION, home: homeId(service.cfg.home) } : {};
        return json(200, { ok: true, app: 'masna', ...own, deployment: service.cfg.deployment, db: opts.dbKind });
      }

      if (path === '/webhook/github') {
        if (method !== 'POST') return send(405, 'POST only', 'text/plain');
        if (!opts.webhookSecret) return json(503, { error: 'webhooks disabled: set MASNA_WEBHOOK_SECRET' });
        const body = await readBody(req);
        if (!verifySignature(opts.webhookSecret, body, header(req, 'x-hub-signature-256'))) return json(401, { error: 'bad signature' });
        let payload: unknown;
        try {
          payload = JSON.parse(body.toString('utf8'));
        } catch {
          return json(400, { error: 'invalid JSON' });
        }
        const r = await handleWebhook({ event: header(req, 'x-github-event') ?? '', payload, projects: service.cfg.projects, ledger });
        if (r.queued) void service.drain();
        return json(r.status, r);
      }

      // --- Dashboard access control -----------------------------------------------------
      if (!opts.dashboardPassword && !LOOPBACK_HOSTS.test(req.headers.host ?? '')) {
        return send(403, 'Dashboard without a password only answers on localhost. Set MASNA_DASHBOARD_PASSWORD.', 'text/plain');
      }
      const session = sessionOf(req);
      const getOrHead = method === 'GET' || method === 'HEAD';
      const isApi = path === '/api' || path.startsWith('/api/');

      if (path === '/api/login') {
        if (method !== 'POST' || !sameOrigin(req)) return json(403, { error: 'forbidden' });
        if (!signInNeeded) return json(200, { ok: true });
        let password = '';
        let token = '';
        try {
          const v = JSON.parse((await readBody(req, 4096)).toString('utf8'));
          password = typeof v?.password === 'string' ? v.password : '';
          token = typeof v?.token === 'string' ? v.token : '';
        } catch {
          return json(400, { error: 'invalid JSON' });
        }
        if (localKey) {
          if (!signInTokenOk(localKey, token)) return json(401, { error: 'this sign-in link no longer works' });
        } else if (!(await passwordOk(password))) return json(401, { error: 'wrong password' });
        return send(200, JSON.stringify({ ok: true }), 'application/json', { 'Set-Cookie': newSessionCookie() });
      }

      // --- Sign-in gate ----------------------------------------------------------------
      if (localKey && path === '/login' && getOrHead && signInTokenOk(localKey, url.searchParams.get('token') ?? '')) {
        return redirect(safeNext(url.searchParams.get('next')), { 'Set-Cookie': newSessionCookie(), 'Referrer-Policy': 'no-referrer' });
      }
      if (signInNeeded && !session) {
        if (isApi) return json(401, { error: 'sign in required', ...(localKey ? { signIn: 'link' } : {}) });
        if (!getOrHead) return send(405, MOVED, 'text/plain; charset=utf-8');
        // The sign-in page and the app's static assets hold no data.
        if (path === '/login' || path.startsWith('/_next/static/') || path.startsWith('/brand/') || path === '/favicon.ico') {
          return serveApp(path, res, opts.dashboardOut ?? appOutDir());
        }
        return redirect(`/login?next=${encodeURIComponent(path + url.search)}`);
      }

      if (await githubApp(req, path, url, send)) return;

      // --- JSON API -------------------------------------------------------------------
      if (path === '/api/events' && method === 'GET') return serveEvents(req, res, watcher);
      const proof = /^\/api\/tasks\/(\d+)\/proof\/([^/]+)$/.exec(path);
      if (proof && method === 'GET') return serveProof(res, service.cfg.home, Number(proof[1]), proof[2]);
      if (isApi) {
        const csrf = csrfFor(session);
        const view: SessionView = {
          authed: Boolean(session), passwordSet: Boolean(opts.dashboardPassword), deployment: service.cfg.deployment,
          actor: actions.actor, csrf, can: actions.can(), version: VERSION, inContainer: inContainer(), desktop: inDesktopApp(),
        };
        const handled = await handleApi(req, path, url, {
          deps: apiDeps, actions, session: view, logoutCookie: LOGOUT_COOKIE,
          json: (status, v, extra = {}) => send(status, JSON.stringify(v, null, 2), 'application/json', extra),
          csrfOk: (token) => token.length === csrf.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(csrf)),
        });
        if (handled) return;
        const m = /^\/api\/projects\/([^/]+)\/(decisions|report)$/.exec(path);
        if (m && getOrHead) {
          const p = service.project(m[1]);
          if (!p) return json(404, { error: 'unknown project' });
          const decisions = await ledger.latestDecisions(p.id);
          if (m[2] === 'decisions') return json(200, decisions);
          return json(200, buildReport(p.id, decisions, await ledger.outcomes(p.id)));
        }
        return json(404, { error: 'not found' });
      }

      // --- Dashboard app (static Next.js export) at the root -------------------------------
      if (!getOrHead) return send(405, MOVED, 'text/plain; charset=utf-8');
      // Old addresses (posted links, bookmarks) move permanently. After the gate, so a signed-out
      // visitor learns nothing, not even which project a task belongs to.
      const moved = await legacyRedirect(path, url.search, async (id) => {
        return (await (service.tasks?.store ?? new TaskStore(ledger)).get(id)) ?? null;
      });
      if (moved) return send(301, '', 'text/plain', { Location: moved });
      return serveApp(path, res, opts.dashboardOut ?? appOutDir());
    } catch (e) {
      if ((e as Error).message === 'body too large') {
        res.on('finish', () => req.destroy());
        return send(413, 'Payload too large', 'text/plain', { Connection: 'close' });
      }
      console.error(e);
      return send(500, 'Internal error', 'text/plain');
    }
  };
  const server = http.createServer((req, res) => void watchSlow(req, res, () => answer(req, res)));
  // A page was given an older answer from GitHub: it asks again once the new one is in.
  service.kept.onChanged = (about) => watcher.tell({ type: 'github', project: about.project, ...(about.pr === undefined ? {} : { pr: about.pr }) });
  server.on('listening', () => watcher.start());
  server.on('close', () => watcher.stop());
  // Looked at hourly; an image is rebuilt when it is a week old.
  server.once('listening', () => {
    const timers = [setTimeout(update, 5 * 60_000), setInterval(update, 60 * 60_000)];
    for (const t of timers) t.unref();
    server.on('close', () => timers.forEach(clearInterval));
  });
  // Open event streams would otherwise keep close() waiting until every browser tab goes away.
  const close = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => {
    watcher.endStreams();
    actions.setup.stop();
    return close(cb);
  }) as typeof server.close;
  // Tests reach the watcher through the server object.
  (server as http.Server & { changeWatcher?: ChangeWatcher }).changeWatcher = watcher;
  return server;
}
