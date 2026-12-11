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
import { enforceSettings, type ProjectConfig } from './config.ts';
import { runEnforce } from './cli-enforce.ts';
import { enforceBanner, enforcePanel, type EnforceView } from './dashboard-enforce.ts';
import { graduationReport } from './enforce/state.ts';
import { currentMonth, SpendStore } from './cost/spend.ts';
import { ProofStore } from './proof/store.ts';
import { costOverview, costProject } from './dashboard-cost.ts';
import { loadPolicy } from './gate.ts';
import { buildReport } from './outcomes.ts';
import type { FactoryService } from './service.ts';
import { handleWebhook, verifySignature } from './webhook.ts';

const MAX_BODY = 5 * 1024 * 1024; // GitHub caps webhook payloads at 25MB; PR events are far smaller
const SESSION_TTL_MS = 12 * 3600_000;
const LOOPBACK_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export interface ServerOptions extends ServeSettings {
  service: FactoryService;
  dbKind: 'sqlite' | 'postgres';
  secureCookies?: boolean;
  /** Individual mode: the email the dashboard approves plans as (FACTORY_USER, else git user.email). */
  actor?: string;
}

export function createServer(opts: ServerOptions): http.Server {
  const { service } = opts;
  const ledger = service.ledger;
  const spend = new SpendStore(ledger.db);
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

  const ctxFor = (session: string | null): PageCtx => ({
    cfg: service.cfg,
    dbKind: opts.dbKind,
    csrf: csrfFor(session),
    authed: Boolean(session),
    passwordSet: Boolean(opts.dashboardPassword),
  });

  /** What a person must know about a project's plumbing. Token presence only, never values. */
  const healthOf = async (p: ProjectConfig): Promise<ProjectHealth> => {
    const jobs = (await ledger.recentJobs(500)).filter((j) => j.project === p.id);
    return {
      poll: service.pollStatus.get(p.id),
      readTokenSet: Boolean(process.env[p.tokenEnv]),
      writeTokenSet: p.mode === 'advisory' ? Boolean(p.writeTokenEnv && process.env[p.writeTokenEnv]) : null,
      failedJobs: jobs.filter((j) => j.status === 'failed').length,
      inFlight: jobs.filter((j) => j.status === 'queued' || j.status === 'running').length,
    };
  };

  /** Everything the Enforcement panel shows for one project. GitHub reads are cached by the enforcer. */
  const enforceViewOf = async (p: ProjectConfig): Promise<EnforceView> => {
    const st = service.enforce!.state;
    const host = service.hostOf(p);
    const view: EnforceView = {
      p,
      settings: enforceSettings(p),
      tiers: (await graduationReport(ledger, st, p.id)).tiers,
      on: await st.tiersOn(p.id),
      killed: await st.killed(p.id),
      policyAuto: null,
      problems: null,
      dropBacks: await st.dropBacks(p.id),
      recent: (await ledger.events({ project: p.id, limit: 200 })).filter((e) => e.type.startsWith('enforce.')).slice(0, 10),
    };
    try {
      const policy = (await loadPolicy(p, host)).policy;
      view.policyAuto = { low: policy.autoMerge.low, medium: policy.autoMerge.medium };
    } catch {
      // the panel then shows tiers without the policy ceiling; switching still checks it
    }
    if (p.mode === 'enforce') {
      try {
        view.problems = (await service.enforce!.enforcer.rules(p, await host.getDefaultBranch())).problems;
      } catch (e) {
        view.rulesError = (e as Error).message;
      }
    }
    return view;
  };

  return http.createServer(async (req, res) => {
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
        const given = crypto.createHash('sha256').update(form.get('password') ?? '').digest();
        const want = crypto.createHash('sha256').update(opts.dashboardPassword).digest();
        if (!crypto.timingSafeEqual(given, want)) {
          await new Promise((r) => setTimeout(r, 700)); // slow down guessing
          return send(401, loginPage('Wrong password.'));
        }
        const exp = String(Date.now() + SESSION_TTL_MS);
        const cookie = `fs_session=${exp}.${sign(`s:${exp}`)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_MS / 1000}${opts.secureCookies ? '; Secure' : ''}`;
        return redirect('/', { 'Set-Cookie': cookie });
      }

      if (opts.dashboardPassword && !session) {
        if (path.startsWith('/api/')) return json(401, { error: 'sign in required' });
        return redirect('/login');
      }

      // --- Actions (POST + CSRF + same origin) -----------------------------------------
      if (method === 'POST') {
        const form = new URLSearchParams((await readBody(req, 128 * 1024)).toString('utf8'));
        const token = form.get('csrf') ?? '';
        const want = csrfFor(session);
        if (!sameOrigin(req) || token.length !== want.length || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(want))) {
          return send(403, 'Forbidden (CSRF check failed)', 'text/plain');
        }
        if (path === '/logout') return redirect('/login', { 'Set-Cookie': 'fs_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' });
        if (path === '/poll') {
          void service.poll().then(() => service.drain());
          return redirect('/');
        }
        let m = /^\/projects\/([^/]+)\/poll$/.exec(path);
        if (m) {
          const p = service.project(m[1]);
          if (!p) return send(404, messagePage(ctxFor(session), 'Not found', 'No such project.'));
          void service.poll([p.id]).then(() => service.drain());
          return redirect(`/projects/${p.id}`);
        }
        m = /^\/projects\/([^/]+)\/prs\/(\d+)\/rejudge$/.exec(path);
        if (m) {
          const p = service.project(m[1]);
          if (!p) return send(404, messagePage(ctxFor(session), 'Not found', 'No such project.'));
          await ledger.enqueue(p.id, Number(m[2]), 'gate', 'dashboard: re-check');
          void service.drain();
          return redirect(`/projects/${p.id}/prs/${m[2]}`);
        }
        // --- Enforcement (phase 3) ---
        // A team dashboard without a password cannot tell people apart: anyone may stop, nobody may start.
        const anonymousTeam = service.cfg.deployment === 'team' && !opts.dashboardPassword;
        const actor = opts.actor ?? 'dashboard';
        if (path === '/kill') {
          const st = service.enforce?.state;
          const target = form.get('project') ?? '*';
          const on = form.get('on') === '1';
          if (!st || (target !== '*' && !service.project(target))) return send(404, messagePage(ctxFor(session), 'Not found', 'No such project, or no project uses enforce mode.'));
          if (!on && anonymousTeam) return send(403, messagePage(ctxFor(session), 'Not allowed', 'Set FACTORY_DASHBOARD_PASSWORD to resume auto-merging from the team dashboard, or use: factory kill off'));
          await st.setKill(target, on, actor);
          void service.poll(target === '*' ? undefined : [target]).then(() => service.drain());
          return redirect(target === '*' ? '/' : `/projects/${target}`);
        }
        m = /^\/projects\/([^/]+)\/enforce$/.exec(path);
        if (m) {
          const p = service.project(m[1]);
          const st = service.enforce?.state;
          const tier = form.get('tier');
          if (!p || !st) return send(404, messagePage(ctxFor(session), 'Not found', 'No such project, or it does not use enforce mode.'));
          if (anonymousTeam) return send(403, messagePage(ctxFor(session), 'Not allowed', 'Set FACTORY_DASHBOARD_PASSWORD to switch tiers from the team dashboard, or use: factory enforce'));
          if (tier !== 'low' && tier !== 'medium') return send(400, messagePage(ctxFor(session), 'Bad request', 'The tier must be low or medium.'));
          try {
            const policy = (await loadPolicy(p, service.hostOf(p))).policy;
            await runEnforce({ project: p.id, tier, on: form.get('on') === '1', force: form.get('force') === '1' }, { state: st, report: await graduationReport(ledger, st, p.id), policy, actor });
          } catch (e) {
            return send(409, messagePage(ctxFor(session), 'Not switched', (e as Error).message));
          }
          void service.poll([p.id]).then(() => service.drain());
          return redirect(`/projects/${p.id}`);
        }
        // --- Tasks (phase 2) ---
        if (path === '/tasks') {
          const tasks = service.tasks;
          const piped = service.cfg.projects.filter((p) => p.pipeline);
          const p = piped.find((x) => x.id === form.get('project'));
          const title = (form.get('title') ?? '').trim().slice(0, 200);
          const text = (form.get('body') ?? '').slice(0, 20000);
          if (!tasks || !p || !title) {
            return send(400, newTaskPage(ctxFor(session), { piped, selected: form.get('project') ?? undefined, title, body: text, error: !p ? 'Pick a project that has the pipeline on.' : 'Write a title for the task.' }));
          }
          const t = await tasks.store.create({ project: p.id, source: 'dashboard', title, body: text });
          await ledger.enqueue(p.id, t.id, 'task', 'dashboard: new task');
          void service.drain();
          return redirect(`/tasks/${t.id}`);
        }
        m = /^\/tasks\/(\d+)\/(approve|revise|retry|cancel)$/.exec(path);
        if (m) {
          const tasks = service.tasks;
          const id = Number(m[1]);
          const task = tasks ? await tasks.store.get(id) : null;
          if (!tasks || !task) return send(404, messagePage(ctxFor(session), 'Not found', 'No such task.'));
          const action = m[2];
          if (action === 'approve' || action === 'revise') {
            if (service.cfg.deployment === 'team') {
              return send(403, messagePage(ctxFor(session), 'Approve in Linear', 'The team dashboard cannot tell who you are yet, so plans are approved on the Linear issue (/approve or the Approved status).'));
            }
            if (!opts.actor) return send(403, messagePage(ctxFor(session), 'Who are you?', 'Set FACTORY_USER to your email (or set git user.email) and restart the factory to approve here.'));
            const actor = { email: opts.actor };
            // The form carries the hash of the plan on the page: approving binds to what the person read.
            const seen = form.get('plan_hash') ?? '';
            const r = action === 'approve' ? await tasks.pipeline.approve(id, actor, seen) : await tasks.pipeline.revise(id, (form.get('notes') ?? '').trim(), actor, seen);
            if (!r.ok) return send(403, messagePage(ctxFor(session), 'Not allowed', `${opts.actor} cannot do that: ${r.reason}.`));
          } else if (action === 'retry') await tasks.pipeline.retry(id, opts.actor ?? 'dashboard');
          else await tasks.pipeline.cancel(id, opts.actor ?? 'dashboard');
          void service.drain();
          return redirect(`/tasks/${id}`);
        }
        return send(404, 'Not found', 'text/plain');
      }
      if (method !== 'GET' && method !== 'HEAD') return send(405, 'Method not allowed', 'text/plain');

      const ctx = ctxFor(session);

      // --- JSON API -------------------------------------------------------------------
      if (path === '/api/projects') {
        return json(200, service.cfg.projects.map(({ id, repo, mode, advisoryChannel, policyPath }) => ({ id, repo, mode, advisoryChannel, policyPath })));
      }
      let m = /^\/api\/projects\/([^/]+)\/(decisions|report)$/.exec(path);
      if (m) {
        const p = service.project(m[1]);
        if (!p) return json(404, { error: 'unknown project' });
        const decisions = await ledger.latestDecisions(p.id);
        if (m[2] === 'decisions') return json(200, decisions);
        return json(200, buildReport(p.id, decisions, await ledger.outcomes(p.id)));
      }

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
      if (m) {
        // Only plain names the factory writes: no dots before .png, no slashes, no case games.
        if (!/^[a-z0-9-]+\.png$/.test(m[2])) return send(404, 'Not found', 'text/plain');
        const file = nodePath.join(service.cfg.home, 'proof', String(Number(m[1])), m[2]);
        let data: Buffer;
        try {
          data = fs.readFileSync(file);
        } catch {
          return send(404, 'Not found', 'text/plain');
        }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
        return res.end(data);
      }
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
      if ((e as Error).message === 'body too large') return send(413, 'Payload too large', 'text/plain');
      console.error(e);
      return send(500, 'Internal error', 'text/plain');
    }
  });
}

function header(req: http.IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Browsers send Origin on POST; it must match the Host we were reached on. */
function sameOrigin(req: http.IncomingMessage): boolean {
  const origin = header(req, 'origin');
  if (!origin) return false;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function readBody(req: http.IncomingMessage, limit = MAX_BODY): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
