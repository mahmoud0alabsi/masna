// HTTP front door: GitHub webhook intake, the dashboard, and a small JSON API.
// Security model:
//  - Webhooks are accepted only with a valid HMAC signature (FACTORY_WEBHOOK_SECRET).
//  - Dashboard: no password is allowed only on loopback (individual mode); the
//    Host header is then pinned to localhost to stop DNS-rebinding. With a
//    password, sessions are signed cookies (HttpOnly, SameSite=Strict).
//  - Every state-changing request is a POST with a CSRF token and a same-origin check.

import { recentRevertsSection, watchSection } from './revert/render.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import nodePath from 'node:path';
import type { ServeSettings } from './config.ts';
import { activityPage, loginPage, messagePage, overviewPage, prPage, projectPage, type PageCtx, type ProjectHealth } from './dashboard.ts';
import { newTaskPage, taskPage, tasksPage } from './dashboard-tasks.ts';
import type { ProjectConfig } from './config.ts';
import { enforceBanner, enforcePanel, type EnforceView } from './dashboard-enforce.ts';
import { currentMonth, SpendStore } from './cost/spend.ts';
import { ProofStore } from './proof/store.ts';
import { costOverview, costProject } from './dashboard-cost.ts';
import { buildReport } from './outcomes.ts';
import type { FactoryService } from './service.ts';
import { handleWebhook, verifySignature } from './webhook.ts';
import { Actions } from './api/actions.ts';
import { header, readBody, sameOrigin } from './api/http.ts';
import { handleApi } from './api/routes.ts';
import { ChangeWatcher, serveEvents } from './api/events.ts';
import { APP_BASE, appOutDir, serveApp, serveProof } from './api/static.ts';
import type { SessionView } from './api/types.ts';
import { enforceViewOf as viewEnforceOf, healthOf as viewHealthOf, type ApiDeps } from './api/views.ts';

const SESSION_TTL_MS = 12 * 3600_000;
const LOGOUT_COOKIE = 'fs_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0';
const LOOPBACK_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export interface ServerOptions extends ServeSettings {
  service: FactoryService;
  dbKind: 'sqlite' | 'postgres';
  secureCookies?: boolean;
  /** Individual mode: the email the dashboard approves plans as (FACTORY_USER, else git user.email). */
  actor?: string;
  /** Where the built dashboard app lives (default dashboard/out, or FACTORY_DASHBOARD_OUT). */
  dashboardOut?: string;
}

export function createServer(opts: ServerOptions): http.Server {
  const { service } = opts;
  const ledger = service.ledger;
  const spend = new SpendStore(ledger.db);
  const actions = new Actions({ service, actor: opts.actor ?? null, passwordSet: Boolean(opts.dashboardPassword) });
  const apiDeps: ApiDeps = { service, spend };
  const watcher = new ChangeWatcher({ db: ledger.db });
  actions.onChange = () => void watcher.nudge();
  // Session/CSRF key: derived from the password so every replica of a team deployment agrees;
  // random per process when there is no password (single local instance).
  const key = opts.dashboardPassword
    ? crypto.createHash('sha256').update(`software-factory-session:${opts.dashboardPassword}`).digest()
    : crypto.randomBytes(32);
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
  const passwordOk = async (given: string): Promise<boolean> => {
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(opts.dashboardPassword ?? '').digest();
    if (crypto.timingSafeEqual(a, b)) return true;
    await new Promise((r) => setTimeout(r, 700)); // slow down guessing
    return false;
  };
  const newSessionCookie = (): string => {
    const exp = String(Date.now() + SESSION_TTL_MS);
    return `fs_session=${exp}.${sign(`s:${exp}`)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_MS / 1000}${opts.secureCookies ? '; Secure' : ''}`;
  };

  const ctxFor = (session: string | null): PageCtx => ({
    cfg: service.cfg,
    dbKind: opts.dbKind,
    csrf: csrfFor(session),
    authed: Boolean(session),
    passwordSet: Boolean(opts.dashboardPassword),
  });

  const healthOf = (p: ProjectConfig): Promise<ProjectHealth> => viewHealthOf(apiDeps, p);
  const enforceViewOf = (p: ProjectConfig): Promise<EnforceView> => viewEnforceOf(service, p);

  const server = http.createServer(async (req, res) => {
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
      if (path === '/healthz') return json(200, { ok: true, deployment: service.cfg.deployment, db: opts.dbKind });

      if (path === '/webhook/github') {
        if (method !== 'POST') return send(405, 'POST only', 'text/plain');
        if (!opts.webhookSecret) return json(503, { error: 'webhooks disabled: set FACTORY_WEBHOOK_SECRET' });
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
        return send(403, 'Dashboard without a password only answers on localhost. Set FACTORY_DASHBOARD_PASSWORD.', 'text/plain');
      }
      let session = sessionOf(req);

      if (path === '/login') {
        if (!opts.dashboardPassword) return redirect('/');
        if (method === 'GET') return send(200, loginPage());
        if (method !== 'POST' || !sameOrigin(req)) return send(403, 'Forbidden', 'text/plain');
        const form = new URLSearchParams((await readBody(req, 4096)).toString('utf8'));
        if (!(await passwordOk(form.get('password') ?? ''))) return send(401, loginPage('Wrong password.'));
        return redirect('/', { 'Set-Cookie': newSessionCookie() });
      }
      if (path === '/api/login') {
        if (method !== 'POST' || !sameOrigin(req)) return json(403, { error: 'forbidden' });
        if (!opts.dashboardPassword) return json(200, { ok: true });
        let password = '';
        try {
          const v = JSON.parse((await readBody(req, 4096)).toString('utf8'));
          password = typeof v?.password === 'string' ? v.password : '';
        } catch {
          return json(400, { error: 'invalid JSON' });
        }
        if (!(await passwordOk(password))) return json(401, { error: 'wrong password' });
        return send(200, JSON.stringify({ ok: true }), 'application/json', { 'Set-Cookie': newSessionCookie() });
      }

      if (opts.dashboardPassword && !session) {
        if (path.startsWith('/api/')) return json(401, { error: 'sign in required' });
        if (path === APP_BASE || path.startsWith(APP_BASE + '/')) {
          // The app's own sign-in page and its static assets hold no data.
          const rest = path.slice(APP_BASE.length);
          if ((method === 'GET' || method === 'HEAD') && (rest === '/login' || rest.startsWith('/_next/static/') || rest === '/favicon.ico')) {
            return serveApp(rest, res, opts.dashboardOut ?? appOutDir());
          }
          return redirect(`${APP_BASE}/login?next=${encodeURIComponent(path + url.search)}`);
        }
        return redirect('/login');
      }

      // --- Dashboard app (static Next.js export) ----------------------------------------
      if ((method === 'GET' || method === 'HEAD') && (path === APP_BASE || path.startsWith(APP_BASE + '/'))) {
        return serveApp(path.slice(APP_BASE.length) || '/', res, opts.dashboardOut ?? appOutDir());
      }

      // --- JSON API (dashboard app) ------------------------------------------------------
      if (path === '/api/events' && method === 'GET') return serveEvents(req, res, watcher);
      const proof = /^\/api\/tasks\/(\d+)\/proof\/([^/]+)$/.exec(path);
      if (proof && method === 'GET') return serveProof(res, service.cfg.home, Number(proof[1]), proof[2]);
      if (path.startsWith('/api/')) {
        const csrf = csrfFor(session);
        const view: SessionView = {
          authed: Boolean(session), passwordSet: Boolean(opts.dashboardPassword), deployment: service.cfg.deployment,
          actor: opts.actor ?? null, csrf, can: actions.can(),
        };
        const handled = await handleApi(req, path, url, {
          deps: apiDeps, actions, session: view, logoutCookie: LOGOUT_COOKIE,
          json: (status, v, extra = {}) => send(status, JSON.stringify(v, null, 2), 'application/json', extra),
          csrfOk: (token) => token.length === csrf.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(csrf)),
        });
        if (handled) return;
      }

      // --- Actions (POST + CSRF + same origin) -----------------------------------------
      if (method === 'POST') {
        const form = new URLSearchParams((await readBody(req, 128 * 1024)).toString('utf8'));
        const token = form.get('csrf') ?? '';
        const want = csrfFor(session);
        if (!sameOrigin(req) || token.length !== want.length || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(want))) {
          return send(403, 'Forbidden (CSRF check failed)', 'text/plain');
        }
        if (path === '/logout') return redirect('/login', { 'Set-Cookie': LOGOUT_COOKIE });
        // Every action runs through Actions, the same code the JSON API calls.
        const page = (r: { status: number; title?: string; error?: string }) => send(r.status, messagePage(ctxFor(session), r.title ?? 'Not done', r.error ?? ''));
        if (path === '/poll') {
          await actions.poll();
          return redirect('/');
        }
        let m = /^\/projects\/([^/]+)\/poll$/.exec(path);
        if (m) {
          const r = await actions.poll(m[1]);
          return r.ok ? redirect(`/projects/${m[1]}`) : page(r);
        }
        m = /^\/projects\/([^/]+)\/prs\/(\d+)\/rejudge$/.exec(path);
        if (m) {
          const r = await actions.recheck(m[1], Number(m[2]));
          return r.ok ? redirect(`/projects/${m[1]}/prs/${m[2]}`) : page(r);
        }
        if (path === '/kill') {
          const target = form.get('project') ?? '*';
          const r = await actions.kill(target, form.get('on') === '1');
          return r.ok ? redirect(target === '*' ? '/' : `/projects/${target}`) : page(r);
        }
        m = /^\/projects\/([^/]+)\/enforce$/.exec(path);
        if (m) {
          const r = await actions.tier(m[1], form.get('tier') ?? '', form.get('on') === '1', form.get('force') === '1');
          return r.ok ? redirect(`/projects/${m[1]}`) : page(r);
        }
        if (path === '/tasks') {
          const piped = service.cfg.projects.filter((p) => p.pipeline);
          const title = (form.get('title') ?? '').trim().slice(0, 200);
          const text = (form.get('body') ?? '').slice(0, 20000);
          const r = await actions.createTask(form.get('project') ?? '', title, text);
          if (!r.ok) return send(400, newTaskPage(ctxFor(session), { piped, selected: form.get('project') ?? undefined, title, body: text, error: r.error }));
          return redirect(`/tasks/${r.id}`);
        }
        m = /^\/tasks\/(\d+)\/(approve|revise|retry|cancel)$/.exec(path);
        if (m) {
          const id = Number(m[1]);
          const r = await actions.taskAction(id, m[2] as 'approve' | 'revise' | 'retry' | 'cancel', form.get('plan_hash') ?? '', form.get('notes') ?? '');
          return r.ok ? redirect(`/tasks/${id}`) : page(r);
        }
        return send(404, 'Not found', 'text/plain');
      }
      if (method !== 'GET' && method !== 'HEAD') return send(405, 'Method not allowed', 'text/plain');

      const ctx = ctxFor(session);

      // --- JSON API -------------------------------------------------------------------
      let m = /^\/api\/projects\/([^/]+)\/(decisions|report)$/.exec(path);
      if (m) {
        const p = service.project(m[1]);
        if (!p) return json(404, { error: 'unknown project' });
        const decisions = await ledger.latestDecisions(p.id);
        if (m[2] === 'decisions') return json(200, decisions);
        return json(200, buildReport(p.id, decisions, await ledger.outcomes(p.id)));
      }

      if (path.startsWith('/api/')) return json(404, { error: 'not found' });

      // --- Pages ----------------------------------------------------------------------
      if (path === '/') {
        const projects = await Promise.all(
          service.cfg.projects.map(async (p) => {
            const decisions = await ledger.latestDecisions(p.id);
            const outcomes = await ledger.outcomes(p.id);
            return { p, decisions, outcomes, report: buildReport(p.id, decisions, outcomes), health: await healthOf(p) };
          }),
        );
        const views = [];
        for (const p of service.cfg.projects.filter((x) => x.mode === 'enforce')) views.push(await enforceViewOf(p));
        return send(200, overviewPage(ctx, { projects, jobs: await ledger.jobCounts(), pollSeconds: opts.pollSeconds, enforceHtml: enforceBanner(ctx, views), costHtml: costOverview(await spend.summary(currentMonth())) }));
      }
      m = /^\/projects\/([^/]+)$/.exec(path);
      if (m) {
        const p = service.project(m[1]);
        if (!p) return send(404, messagePage(ctx, 'Not found', 'No such project.'));
        const decisions = await ledger.latestDecisions(p.id);
        const outcomes = await ledger.outcomes(p.id);
        const filter = ['open', 'would_auto_merge', 'needs_human', 'blocked', 'pending', 'all'].includes(url.searchParams.get('filter') ?? '')
          ? url.searchParams.get('filter')!
          : 'open';
        const enforceHtml = service.enforce && (p.mode === 'enforce' || p.enforce) ? enforcePanel(ctx, await enforceViewOf(p)) : undefined;
        return send(200, projectPage(ctx, { p, decisions, outcomes, report: buildReport(p.id, decisions, outcomes), filter, health: await healthOf(p), enforceHtml, costHtml: costProject(await spend.summary(currentMonth(), p.id)), revertsHtml: service.reverts ? recentRevertsSection(await service.reverts.store.recent(p.id, 10), p.id) : undefined }));
      }
      m = /^\/projects\/([^/]+)\/prs\/(\d+)$/.exec(path);
      if (m) {
        const p = service.project(m[1]);
        const n = Number(m[2]);
        const history = p ? await ledger.decisionHistory(p.id, n) : [];
        if (!p || !history.length) return send(404, messagePage(ctx, 'Not found', 'No decision recorded for this PR yet.'));
        const facts = await ledger.decisionFacts(history[0].id);
        const outcome = (await ledger.outcomes(p.id)).get(`${p.id}#${n}`);
        const report = await ledger.getReport(p.id, n, p.advisoryChannel);
        const inFlight = (await ledger.recentJobs(500)).some((j) => j.project === p.id && j.prNumber === n && (j.status === 'queued' || j.status === 'running'));
        const afterHtml = service.reverts ? watchSection(await service.reverts.store.get(p.id, n), p.repo) : undefined;
        return send(200, prPage(ctx, { p, history, files: facts?.files ?? [], outcome, report, inFlight, afterHtml }));
      }
      if (path === '/tasks' || /^\/projects\/[^/]+\/tasks$/.test(path)) {
        const piped = service.cfg.projects.filter((p) => p.pipeline);
        const pid = /^\/projects\/([^/]+)\/tasks$/.exec(path)?.[1];
        const project = pid ? (piped.find((p) => p.id === pid) ?? null) : null;
        if (pid && !project) return send(404, messagePage(ctx, 'Not found', 'No such project, or its pipeline is off.'));
        const tasks = service.tasks ? await service.tasks.store.list(project?.id) : [];
        return send(200, tasksPage(ctx, { tasks, project, piped }));
      }
      if (path === '/tasks/new' || /^\/projects\/[^/]+\/tasks\/new$/.test(path)) {
        const piped = service.cfg.projects.filter((p) => p.pipeline);
        const selected = /^\/projects\/([^/]+)\/tasks\/new$/.exec(path)?.[1] ?? url.searchParams.get('project') ?? piped[0]?.id;
        return send(200, newTaskPage(ctx, { piped, selected }));
      }
      m = /^\/tasks\/(\d+)\/proof\/([^/]+)$/.exec(path);
      if (m) return serveProof(res, service.cfg.home, Number(m[1]), m[2]);
      m = /^\/tasks\/(\d+)$/.exec(path);
      if (m) {
        const task = service.tasks ? await service.tasks.store.get(Number(m[1])) : null;
        if (!task || !service.tasks) return send(404, messagePage(ctx, 'Not found', 'No such task.'));
        const project = service.project(task.project);
        const [runs, events, need, decisions, proof] = await Promise.all([
          service.tasks.store.runs(task.id),
          ledger.events({ project: task.project, limit: 1000 }),
          task.state === 'plan_review' ? service.tasks.pipeline.approversFor(task) : Promise.resolve(null),
          task.prNumber ? ledger.latestDecisions(task.project) : Promise.resolve([]),
          new ProofStore(ledger.db).latest(task.id),
        ]);
        const team = service.cfg.deployment === 'team';
        const approveNote = team
          ? 'Approve on the Linear issue: the team dashboard cannot tell who you are yet.'
          : opts.actor
            ? `You are signed in to this factory as ${opts.actor}.`
            : 'Set FACTORY_USER to your email to approve here.';
        return send(200, taskPage(ctx, {
          task, project, runs,
          events: events.filter((e) => e.payload?.task === task.id),
          decision: decisions.find((d) => d.prNumber === task.prNumber),
          need, canApproveHere: !team && Boolean(opts.actor), approveNote, proof,
        }));
      }
      if (path === '/activity') {
        const [events, jobs, verify] = await Promise.all([ledger.events({ limit: 100 }), ledger.recentJobs(50), ledger.verify()]);
        return send(200, activityPage(ctx, { events, jobs, activity: service.activity, verify }));
      }
      return send(404, messagePage(ctx, 'Not found', 'There is nothing at this address.'));
    } catch (e) {
      if ((e as Error).message === 'body too large') {
        res.on('finish', () => req.destroy());
        return send(413, 'Payload too large', 'text/plain', { Connection: 'close' });
      }
      console.error(e);
      return send(500, 'Internal error', 'text/plain');
    }
  });
  server.on('listening', () => watcher.start());
  server.on('close', () => watcher.stop());
  // Open event streams would otherwise keep close() waiting until every browser tab goes away.
  const close = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => {
    watcher.endStreams();
    return close(cb);
  }) as typeof server.close;
  // Tests reach the watcher through the server object.
  (server as http.Server & { changeWatcher?: ChangeWatcher }).changeWatcher = watcher;
  return server;
}
