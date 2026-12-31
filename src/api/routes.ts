// The dashboard's JSON API. Reads are GETs; every action is a JSON POST that must carry the
// session's CSRF token in X-CSRF-Token and come from the same origin. Sign-in is checked by
// the server before this runs.

import { rulesView } from './rules-view.ts';
import { checkFile, isRepoFile } from '../setup/repo-files.ts';
import { memoryView } from './memory-view.ts';
import { setupView } from './setup.ts';
import type http from 'node:http';
import type { Actions } from './actions.ts';
import type { TaskActionName, TaskAskName } from './actions.ts';
import { header, readBody, sameOrigin } from './http.ts';
import type { ActionResult, SessionView } from './types.ts';
import { markSeen, releasesView } from '../releases.ts';
import { factoryView } from './factory-settings.ts';
import { cachedMachine, queueCounts, queueView } from './queue.ts';
import { pipelineView } from './pipeline.ts';
import { realExec } from '../agents/runner.ts';
import { insightsView } from './insights.ts';
import { usageView } from './usage.ts';
import { prDiff, prFileLines, taskDiff, taskFileLines } from './diff.ts';
import { ledgerView, orchestration, prDetail, prList, projectSummaries, runFeed, settingsView, spendView, taskDetail, taskAt, skippedView, taskRows, type ApiDeps } from './views.ts';

const JSON_LIMIT = 128 * 1024;

export interface ApiContext {
  deps: ApiDeps;
  actions: Actions;
  session: SessionView;
  json: (status: number, v: unknown, extra?: Record<string, string>) => void;
  csrfOk: (token: string) => boolean;
  /** Clears the session cookie (POST /api/logout). */
  logoutCookie: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Returns true when it answered the request. */
export async function handleApi(req: http.IncomingMessage, path: string, url: URL, c: ApiContext): Promise<boolean> {
  if (!path.startsWith('/api/')) return false;
  const method = req.method ?? 'GET';
  const { deps, actions, json } = c;
  const notFound = () => json(404, { error: 'not found' });

  if (method === 'POST') {
    const token = header(req, 'x-csrf-token') ?? '';
    if (!sameOrigin(req) || !c.csrfOk(token)) {
      json(403, { error: 'CSRF check failed' });
      return true;
    }
    if (!/^application\/json\b/i.test(header(req, 'content-type') ?? '')) {
      json(415, { error: 'send JSON' });
      return true;
    }
    let body: Record<string, unknown>;
    try {
      const raw = (await readBody(req, JSON_LIMIT)).toString('utf8');
      const v = raw.trim() ? JSON.parse(raw) : {};
      body = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) {
      if ((e as Error).message === 'body too large') throw e;
      json(400, { error: 'invalid JSON' });
      return true;
    }
    const answer = (r: ActionResult) => {
      const { title: _title, ...rest } = r;
      json(r.status, rest);
      return true;
    };
    if (path === '/api/logout') {
      json(200, { ok: true }, { 'Set-Cookie': c.logoutCookie });
      return true;
    }
    if (path === '/api/releases/seen') {
      markSeen(deps.service.cfg.home);
      return json(200, { ok: true }), true;
    }
    if (path === '/api/poll') return answer(await actions.poll(typeof body.project === 'string' ? body.project : undefined));
    if (path === '/api/sync') return answer(await actions.sync(typeof body.project === 'string' ? body.project : undefined));
    if (path === '/api/kill') {
      // Never default the dangerous direction: a missing `on` must not resume auto-merging.
      if (typeof body.on !== 'boolean') return json(400, { ok: false, error: 'on must be true or false' }), true;
      return answer(await actions.kill(str(body.project) || '*', body.on));
    }
    if (path === '/api/jobs/retry') return answer(await actions.retryFailedJobs(typeof body.project === 'string' ? body.project : undefined));
    if (path === '/api/factory/app/existing') return answer(await actions.useExistingApp(body.appId, body.keyFile));
    if (path === '/api/factory/app/disconnect') return answer(await actions.disconnectApp());
    if (path === '/api/factory/workers') return answer(await actions.setWorkers(body.workers));
    if (path === '/api/factory/agent-updates') {
      if (typeof body.on !== 'boolean') return json(400, { ok: false, error: 'on must be true or false' }), true;
      return answer(await actions.setAgentUpdates(body.on));
    }
    if (path === '/api/factory/projects') return answer(await actions.addProject(body.id, body.repo));
    if (path === '/api/setup/build-image') return answer(actions.buildAgentImage());
    if (path === '/api/setup/claude/start') return answer(actions.claudeSignIn('start'));
    if (path === '/api/setup/claude/code') return answer(actions.claudeSignIn('code', body.code));
    if (path === '/api/setup/claude/cancel') return answer(actions.claudeSignIn('cancel'));
    if (path === '/api/setup/key') return answer(await actions.saveKey(body.name, body.value));
    if (path === '/api/setup/policy') return answer(await actions.openPolicyPr(body.project, body.install, body.test));
    if (path === '/api/setup/approver') return answer(await actions.setApprover(body.email));
    if (path === '/api/tasks') return answer(await actions.createTask(str(body.project), str(body.title), str(body.body), str(body.testFirst), str(body.plan)));
    let m = /^\/api\/projects\/([^/]+)\/memory$/.exec(path);
    if (m) return answer(await actions.memoryAsk(m[1], body.change, body.action));
    m = /^\/api\/projects\/([^/]+)\/files$/.exec(path);
    if (m) return answer(await actions.saveRepoFile(m[1], body.file, body.text, body.blob, body.title));
    // Reads nothing and writes nothing: the engine's own reading of a text being edited.
    m = /^\/api\/projects\/([^/]+)\/files\/check$/.exec(path);
    if (m) {
      if (!isRepoFile(body.file) || typeof body.text !== 'string') return json(400, { error: 'send file and text' }), true;
      const r = checkFile(body.file, body.text, body.op);
      return 'status' in r ? (json(r.status, { error: r.error }), true) : (json(200, r), true);
    }
    m = /^\/api\/projects\/([^/]+)\/prs\/(\d+)\/recheck$/.exec(path);
    if (m) return answer(await actions.recheck(m[1], Number(m[2])));
    m = /^\/api\/projects\/([^/]+)\/prs\/(\d+)\/merge$/.exec(path);
    if (m) return answer(await actions.approveAndMerge(m[1], Number(m[2]), str(body.headSha)));
    m = /^\/api\/projects\/([^/]+)\/prs\/(\d+)\/branch$/.exec(path);
    if (m) return answer(await actions.branchChoice(m[1], Number(m[2]), str(body.choice)));
    m = /^\/api\/projects\/([^/]+)\/prs\/(\d+)\/branch\/restore$/.exec(path);
    if (m) return answer(await actions.restoreBranch(m[1], Number(m[2])));
    m = /^\/api\/projects\/([^/]+)\/prs\/(\d+)\/branch\/delete$/.exec(path);
    if (m) return answer(await actions.deleteBranch(m[1], Number(m[2])));
    m = /^\/api\/projects\/([^/]+)\/config$/.exec(path);
    if (m) return answer(await actions.editConfig(m[1], body.patch));
    m = /^\/api\/projects\/([^/]+)\/tier$/.exec(path);
    if (m) return answer(await actions.tier(m[1], str(body.tier), body.on === true, body.force === true));
    m = /^\/api\/tasks\/(\d+)\/(approve|revise|retry|cancel|pause|resume|back-to-plan|accept|tests-approve|tests-revise)$/.exec(path);
    if (m) return answer(await actions.taskAction(Number(m[1]), m[2] as TaskActionName, str(body.planHash), str(body.notes), body.keepStatus === true));
    m = /^\/api\/tasks\/(\d+)\/steps\/(\d+)\/(approve|redo|done)$/.exec(path);
    if (m) return answer(await actions.taskStep(Number(m[1]), Number(m[2]), m[3] as 'approve' | 'redo' | 'done', str(body.hash), str(body.note)));
    m = /^\/api\/tasks\/(\d+)\/(send-back|hint|note)$/.exec(path);
    if (m) return answer(await actions.taskAsk(Number(m[1]), m[2] as TaskAskName, body));
    m = /^\/api\/tasks\/(\d+)\/findings\/(fix|dismiss|restore|follow-up)$/.exec(path);
    if (m) return answer(await actions.taskAsk(Number(m[1]), m[2] as TaskAskName, body));
    notFound();
    return true;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    json(405, { error: 'method not allowed' });
    return true;
  }
  const send = (v: unknown) => (v === null ? notFound() : json(200, v));
  if (path === '/api/session') return send(c.session), true;
  if (path === '/api/releases') return send(releasesView(deps.service.cfg.home)), true;
  if (path === '/api/projects') {
    const summaries = await projectSummaries(deps);
    const cfg = new Map(deps.service.cfg.projects.map((p) => [p.id, p]));
    // advisoryChannel and policyPath were in this answer before the redesign; keep them.
    send(summaries.map((s) => ({ ...s, advisoryChannel: cfg.get(s.id)!.advisoryChannel, policyPath: cfg.get(s.id)!.policyPath })));
    return true;
  }
  if (path === '/api/tasks') return send(await taskRows(deps)), true;
  if (path === '/api/setup') return send(await setupView(deps.service.cfg, { refresh: url.searchParams.get('refresh') === '1' })), true;
  if (path === '/api/setup/policy') {
    const v = await actions.policyFile(url.searchParams.get('project') ?? '');
    return 'ok' in v ? json(v.status, { error: v.error }) : json(200, v), true;
  }
  if (path === '/api/setup/work') return send(actions.setupWork()), true;
  if (path === '/api/factory') {
    return send(await factoryView(deps.service, { actor: c.session.actor, pollSeconds: deps.service.pollSeconds, webhooks: Boolean(deps.serve?.webhooks), password: Boolean(deps.serve?.password) })), true;
  }
  if (path === '/api/queue/counts') {
    return send(await queueCounts(deps.service)), true;
  }
  if (path === '/api/queue') return send(await queueView(deps.service, { machine: await (deps.machine ?? (() => cachedMachine(realExec)))() })), true;
  if (path === '/api/usage') return send(await usageView(deps)), true;
  if (path === '/api/spend') return send(await spendView(deps)), true;
  if (path === '/api/insights') {
    const id = url.searchParams.get('project') || undefined;
    if (id && !deps.service.project(id)) return notFound(), true;
    return send(await insightsView(deps, id, url.searchParams.get('period') === 'week' ? 'week' : 'month')), true;
  }
  if (path === '/api/ledger') {
    const num = (k: string) => {
      const v = url.searchParams.get(k);
      return v && /^\d+$/.test(v) ? Number(v) : undefined;
    };
    send(await ledgerView(deps, url.searchParams.get('project') || undefined, { task: num('task'), pr: num('pr'), limit: num('limit') }));
    return true;
  }
  let m = /^\/api\/projects\/([^/]+)\/files\/(policy|rules)$/.exec(path);
  if (m) {
    const v = await actions.repoFile(m[1], m[2] as 'policy' | 'rules');
    return 'ok' in v ? json(v.status, { error: v.error }) : json(200, v), true;
  }
  m = /^\/api\/tasks\/(\d+)$/.exec(path);
  if (m) return send(await taskDetail(deps, Number(m[1]), c.session.actor)), true;
  m = /^\/api\/projects\/([^/]+)\/tasks\/(\d+)$/.exec(path);
  if (m) return send(await taskAt(deps, m[1], Number(m[2]))), true;
  m = /^\/api\/tasks\/(\d+)\/diff$/.exec(path);
  if (m) return send(await taskDiff(deps, Number(m[1]))), true;
  m = /^\/api\/projects\/([^/]+)\/prs\/(\d+)\/diff$/.exec(path);
  if (m) return send(await prDiff(deps, m[1], Number(m[2]))), true;
  m = /^\/api\/tasks\/(\d+)\/file$/.exec(path);
  if (m) return send(await taskFileLines(deps, Number(m[1]), url.searchParams.get('path') ?? '')), true;
  m = /^\/api\/projects\/([^/]+)\/prs\/(\d+)\/file$/.exec(path);
  if (m) return send(await prFileLines(deps, m[1], Number(m[2]), url.searchParams.get('path') ?? '')), true;
  m = /^\/api\/tasks\/(\d+)\/runs\/(\d+)\/events$/.exec(path);
  if (m) return send(await runFeed(deps, Number(m[1]), Number(m[2]), Number(url.searchParams.get('after')) || 0)), true;
  m = /^\/api\/projects\/([^/]+)\/(orchestration|prs|tasks|settings|spend|pipeline|rules|memory|skipped)$/.exec(path);
  if (m) {
    const [, id, what] = m;
    if (!deps.service.project(id)) return notFound(), true;
    if (what === 'orchestration') send(await orchestration(deps, id));
    else if (what === 'prs') send(await prList(deps, id, url.searchParams.get('filter') ?? 'open', c.session.actor));
    else if (what === 'tasks') send(await taskRows(deps, id));
    else if (what === 'settings') send(await settingsView(deps, id));
    else if (what === 'pipeline') send(await pipelineView(deps, id));
    else if (what === 'rules') send(await rulesView(deps.service, id));
    else if (what === 'memory') send(await memoryView(deps.service, id));
    else if (what === 'skipped') send(await skippedView(deps, id));
    else send(await spendView(deps, id));
    return true;
  }
  m = /^\/api\/projects\/([^/]+)\/prs\/(\d+)$/.exec(path);
  if (m) return send(await prDetail(deps, m[1], Number(m[2]), c.session.actor)), true;
  return false; // the server's older /api routes (decisions, report) answer next
}
