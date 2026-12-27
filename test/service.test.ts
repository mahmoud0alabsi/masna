import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { checkDeployment, type FactoryConfig } from '../src/config.ts';
import { currentMonth, SpendStore } from '../src/cost/spend.ts';
import { SqliteDb } from '../src/db.ts';
import type { GateDecision } from '../src/gate.ts';
import { Ledger } from '../src/ledger.ts';
import { COMMENT_MARKER, GitHubReporter, renderComment, reportDecision } from '../src/reporter.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { handleWebhook, verifySignature } from '../src/webhook.ts';
import { examplePolicyText, FakeHost, file, pr, project } from './helpers.ts';

const memLedger = () => Ledger.open(new SqliteDb(':memory:'));

function hostWithPolicy(): FakeHost {
  const host = new FakeHost();
  host.files.set('main:.masna/policy.yml', examplePolicyText);
  return host;
}

class FakeReporter {
  comments = new Map<number, string>();
  posts = 0;
  checks = 0;
  async upsertComment(prNo: number, body: string, existing?: string | null) {
    this.posts++;
    this.comments.set(prNo, body);
    return existing ?? `c${prNo}`;
  }
  async createCheckRun() {
    this.checks++;
    return 'run1';
  }
}

// ---------------------------------------------------------------------------

describe('deployment modes', () => {
  const cfg = (deployment: 'individual' | 'team'): FactoryConfig => ({ home: '/tmp/x', deployment, projects: [] });
  const s = { host: '127.0.0.1', port: 1, pollSeconds: 60 };

  it('individual: SQLite on localhost needs nothing else', () => {
    assert.deepEqual(checkDeployment(cfg('individual'), s, 'sqlite'), []);
  });
  it('individual: exposing the dashboard beyond localhost needs a password', () => {
    assert.match(checkDeployment(cfg('individual'), { ...s, host: '0.0.0.0' }, 'sqlite')[0], /PASSWORD/);
    assert.deepEqual(checkDeployment(cfg('individual'), { ...s, host: '0.0.0.0', dashboardPassword: 'x' }, 'sqlite'), []);
  });
  it('individual in the Docker image: 0.0.0.0 is the container\'s own network, so no password is needed', () => {
    assert.deepEqual(checkDeployment(cfg('individual'), { ...s, host: '0.0.0.0', inContainer: true }, 'sqlite'), []);
    assert.equal(checkDeployment(cfg('team'), { ...s, host: '0.0.0.0', inContainer: true }, 'sqlite').length, 3);
  });
  it('team: requires Postgres, a dashboard password and a webhook secret', () => {
    const p = checkDeployment(cfg('team'), s, 'sqlite');
    assert.equal(p.length, 3);
    assert.deepEqual(checkDeployment(cfg('team'), { ...s, dashboardPassword: 'x', webhookSecret: 'y' }, 'postgres'), []);
  });
});

describe('webhook intake', () => {
  const secret = 'shh';
  const body = Buffer.from('{"a":1}');
  const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');

  it('verifies the GitHub HMAC signature', () => {
    assert.equal(verifySignature(secret, body, sig), true);
    assert.equal(verifySignature(secret, Buffer.from('{"a":2}'), sig), false);
    assert.equal(verifySignature('other', body, sig), false);
    assert.equal(verifySignature(secret, body, undefined), false);
    assert.equal(verifySignature(secret, body, 'sha1=abc'), false);
  });

  it('maps events to jobs for the matching project only', async () => {
    const ledger = await memLedger();
    const projects = [project('web'), project('api')];
    const repo = { full_name: 'ACME/web', default_branch: 'main' };
    let r = await handleWebhook({ event: 'pull_request', payload: { action: 'opened', repository: repo, pull_request: { number: 7 } }, projects, ledger });
    assert.equal(r.queued, 1);
    r = await handleWebhook({ event: 'pull_request', payload: { action: 'synchronize', repository: repo, pull_request: { number: 7 } }, projects, ledger });
    assert.equal(r.queued, 0); // already queued: coalesced
    r = await handleWebhook({ event: 'pull_request', payload: { action: 'closed', repository: repo, pull_request: { number: 7 } }, projects, ledger });
    assert.equal(r.queued, 1); // outcome job
    r = await handleWebhook({ event: 'check_suite', payload: { action: 'completed', repository: repo, check_suite: { pull_requests: [{ number: 8 }] } }, projects, ledger });
    assert.equal(r.queued, 1);
    r = await handleWebhook({ event: 'pull_request', payload: { action: 'opened', repository: { full_name: 'evil/other' }, pull_request: { number: 1 } }, projects, ledger });
    assert.equal(r.queued, 0);
    assert.match(r.message, /no project/);
    const jobs = await ledger.recentJobs();
    assert.deepEqual(jobs.map((j) => [j.project, j.prNumber, j.kind]).sort(), [['web', 7, 'gate'], ['web', 7, 'outcome'], ['web', 8, 'gate']]);
  });

  it('re-judges open PRs when the policy changes on the default branch', async () => {
    const ledger = await memLedger();
    const service = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [project('web')] }, ledger, {
      hostFor: () => {
        const h = hostWithPolicy();
        h.prs.set(3, pr([file('docs/a.md')], { number: 3 }));
        return h;
      },
      log: () => {},
    });
    await service.judge(project('web'), 3);
    const push = (files: string[], ref = 'refs/heads/main') => ({
      ref,
      repository: { full_name: 'acme/web', default_branch: 'main' },
      commits: [{ added: [], modified: files, removed: [] }],
    });
    assert.equal((await handleWebhook({ event: 'push', payload: push(['README.md']), projects: [project('web')], ledger })).queued, 0);
    assert.equal((await handleWebhook({ event: 'push', payload: push(['.masna/policy.yml'], 'refs/heads/feature'), projects: [project('web')], ledger })).queued, 0);
    assert.equal((await handleWebhook({ event: 'push', payload: push(['.masna/policy.yml']), projects: [project('web')], ledger })).queued, 1);
  });
});

describe('advisory reporter', () => {
  const decision = (over: Partial<GateDecision> = {}): GateDecision => ({
    project: 'web', prNumber: 5, headSha: 'a'.repeat(40), baseSha: 'b'.repeat(40), policyHash: 'p1', policySource: 'repo:main', mode: 'advisory',
    deterministicTier: 'low', finalTier: 'low', verdict: 'would_auto_merge', reasons: ['tier low', 'docs only <script> @team'], tripwires: [],
    facts: pr([file('docs/a.md')]), ...over,
  });
  const advisory = project('web', { mode: 'advisory', writeTokenEnv: 'W' });

  it('renders a marked comment that cannot inject HTML or ping people', () => {
    const body = renderComment(decision(), 'https://factory.example');
    assert.ok(body.startsWith(COMMENT_MARKER));
    assert.match(body, /Would auto-merge/);
    assert.doesNotMatch(body, /<script>/);
    assert.doesNotMatch(body, /@team/);
    assert.match(body, /\(https:\/\/factory\.example\/p\/web\/prs\/5\)/);
    assert.match(body, /does not block or merge/);
  });

  it('posts only in advisory mode and only when the commit or verdict changed', async () => {
    const ledger = await memLedger();
    const reporter = new FakeReporter();
    assert.equal(await reportDecision({ project: project('web'), decision: decision(), ledger, reporter }), 'skipped');
    assert.equal(await reportDecision({ project: advisory, decision: decision(), ledger, reporter }), 'posted');
    assert.equal(await reportDecision({ project: advisory, decision: decision(), ledger, reporter }), 'unchanged');
    assert.equal(await reportDecision({ project: advisory, decision: decision({ verdict: 'needs_human' }), ledger, reporter }), 'posted');
    assert.equal(await reportDecision({ project: advisory, decision: decision({ verdict: 'needs_human', headSha: 'c'.repeat(40) }), ledger, reporter }), 'posted');
    assert.equal(reporter.posts, 3);
    assert.equal(reporter.checks, 0);
    const checkRun = project('web', { mode: 'advisory', writeTokenEnv: 'W', advisoryChannel: 'check_run' });
    assert.equal(await reportDecision({ project: checkRun, decision: decision(), ledger, reporter }), 'posted');
    assert.equal(reporter.checks, 1);
  });

  it('edits its existing comment in place and creates neutral check runs', async () => {
    const calls: { method: string; url: string; body?: any }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ method: init.method!, url, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (init.method === 'GET') return new Response(JSON.stringify([{ id: 1, body: 'hi' }, { id: 42, body: `${COMMENT_MARKER}\nold` }]), { status: 200 });
      return new Response(JSON.stringify({ id: 42 }), { status: 200 });
    }) as typeof fetch;
    const rep = new GitHubReporter({ apiUrl: 'https://api.github.com', repo: 'acme/web', token: 't', fetchFn });
    assert.equal(await rep.upsertComment(5, 'new body'), '42');
    assert.deepEqual(calls.map((c) => c.method), ['GET', 'PATCH']);
    assert.match(calls[1].url, /issues\/comments\/42$/);
    await rep.createCheckRun(decision(), 'summary');
    assert.equal(calls[2].body.conclusion, 'neutral');
    assert.equal(calls[2].body.head_sha, 'a'.repeat(40));
  });
});

describe('factory service: spend', () => {
  it('the risk check is recorded every time it runs, even when the same head is judged again', async () => {
    const ledger = await memLedger();
    const host = new FakeHost();
    host.files.set('main:.masna/policy.yml', examplePolicyText.replace('enabled: false', 'enabled: true'));
    host.prs.set(7, pr([file('docs/a.md')], { number: 7 }));
    const classifier = { classify: async () => ({ tier: 'low' as const, summary: '', concerns: [], model: 'claude-sonnet-5-5', inputTokens: 1_000_000, outputTokens: 100_000 }) };
    const p = project('web');
    const service = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [p] }, ledger, { hostFor: () => host, classifier: () => classifier, log: () => {} });
    await service.judge(p, 7);
    await service.judge(p, 7);
    assert.equal((await ledger.latestDecisions('web')).length, 1);
    const s = await new SpendStore(ledger.db).summary(currentMonth());
    assert.equal(s.bySource.risk_check.calls, 2);
    assert.equal(s.bySource.risk_check.usd, 6, '2 × ($2 + $1) at the default Sonnet 5.5 price');
  });
});

describe('factory service: spend failures', () => {
  it('a spend write that fails never stops the decision', async () => {
    const ledger = await memLedger();
    const host = new FakeHost();
    host.files.set('main:.masna/policy.yml', examplePolicyText.replace('enabled: false', 'enabled: true'));
    host.prs.set(7, pr([file('docs/a.md')], { number: 7 }));
    const classifier = { classify: async () => ({ tier: 'low' as const, summary: '', concerns: [], model: 'claude-sonnet-5-5', inputTokens: 10, outputTokens: 1 }) };
    const p = project('web');
    const service = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [p] }, ledger, { hostFor: () => host, classifier: () => classifier, log: () => {} });
    await ledger.db.query('DROP TABLE spend');
    await service.judge(p, 7);
    assert.equal((await ledger.latestDecisions('web')).length, 1);
  });
});

describe('factory service', () => {
  it('judges, records, posts advisory output, and rechecks when CI is pending', async () => {
    const ledger = await memLedger();
    const host = hostWithPolicy();
    host.prs.set(1, pr([file('docs/a.md')], { number: 1 }));
    host.prs.set(2, pr([file('docs/b.md')], { number: 2, checks: 'pending' }));
    const reporter = new FakeReporter();
    const p = project('web', { mode: 'advisory', writeTokenEnv: 'W' });
    const service = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [p] }, ledger, {
      hostFor: () => host, reporterFor: () => reporter, classifier: () => null, log: () => {},
    });
    const d1 = await service.judge(p, 1);
    assert.equal(d1!.verdict, 'would_auto_merge');
    assert.equal(reporter.posts, 1);
    const d2 = await service.judge(p, 2);
    assert.equal(d2!.verdict, 'pending');
    const recheck = (await ledger.recentJobs()).find((j) => j.prNumber === 2);
    assert.equal(recheck?.reason, 'recheck: CI pending');
    assert.ok(Date.parse(recheck!.runAfter) > Date.now()); // delayed, not immediate
    assert.equal((await ledger.latestDecisions('web')).length, 2);
  });

  it('polls cheaply: only new PRs, new commits, policy changes or pending CI are queued', async () => {
    const ledger = await memLedger();
    const host = hostWithPolicy();
    host.prs.set(1, pr([file('docs/a.md')], { number: 1 }));
    host.prs.set(2, pr([file('docs/b.md')], { number: 2 }));
    const open = () => [...host.prs.values()].map((x) => ({ number: x.number, title: x.title, state: 'open' as const, headSha: x.headSha }));
    host.listPullRequests = async (state) => (state === 'open' ? open() : host.merged);
    const p = project('web');
    const service = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [p] }, ledger, {
      hostFor: () => host, classifier: () => null, log: () => {},
    });
    await service.poll();
    let jobs = await ledger.recentJobs();
    assert.deepEqual(jobs.map((j) => j.reason).sort(), ['poll: new PR', 'poll: new PR']);
    // Work the queue.
    for (let j = await ledger.claimNext(); j; j = await ledger.claimNext()) {
      await service.runJob(j);
      await ledger.completeJob(j.id);
    }
    await service.poll();
    assert.equal((await ledger.jobCounts()).queued ?? 0, 0); // nothing changed → nothing queued

    host.prs.set(2, pr([file('docs/b.md')], { number: 2, headSha: 'd'.repeat(40) }));
    await service.poll();
    jobs = (await ledger.recentJobs()).filter((j) => j.status === 'queued');
    assert.deepEqual(jobs.map((j) => [j.prNumber, j.reason]), [[2, 'poll: new commit']]);
  });

  it('in advisory mode, queues PRs whose verdict has not been posted for the current commit', async () => {
    const ledger = await memLedger();
    const host = hostWithPolicy();
    host.prs.set(1, pr([file('docs/a.md')], { number: 1 }));
    host.listPullRequests = async (state) =>
      state === 'open' ? [{ number: 1, title: 'Change', state: 'open' as const, headSha: host.prs.get(1)!.headSha }] : [];
    const observe = project('web');
    const quiet = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [observe] }, ledger, { hostFor: () => host, classifier: () => null, log: () => {} });
    await quiet.judge(observe, 1); // judged while in observe mode: nothing posted
    const advisory = project('web', { mode: 'advisory', writeTokenEnv: 'W' });
    const reporter = new FakeReporter();
    const loud = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [advisory] }, ledger, {
      hostFor: () => host, reporterFor: () => reporter, classifier: () => null, log: () => {},
    });
    await loud.poll();
    const [job] = await ledger.recentJobs();
    assert.equal(job.reason, 'poll: advisory not posted');
    await loud.runJob((await ledger.claimNext())!);
    assert.equal(reporter.posts, 1);
    await loud.poll();
    assert.equal((await ledger.jobCounts()).queued ?? 0, 0); // posted for this commit → quiet again
  });


  it('an individual factory works only on your PRs and its own; everyone else\'s is left to people', async () => {
    const ledger = await memLedger();
    const host = hostWithPolicy();
    const authors: Record<number, string> = { 1: 'Mahmoud', 2: 'my-bot[bot]', 3: 'alice', 4: 'dependabot[bot]' };
    for (const [n, author] of Object.entries(authors)) host.prs.set(Number(n), pr([file('docs/a.md')], { number: Number(n), author, headSha: `${n}`.repeat(40) }));
    const p = project('web');
    const cfg = { home: '/tmp', deployment: 'individual' as const, projects: [p], githubLogin: 'mahmoud', githubApp: { appId: 1, slug: 'my-bot' } };
    const service = new FactoryService(cfg, ledger, { hostFor: () => host, classifier: () => null, log: () => {} });
    for (const n of [1, 2, 3, 4]) await service.judge(p, n);
    assert.deepEqual((await ledger.latestDecisions('web')).map((d) => d.prNumber).sort(), [1, 2], 'only yours and the bot\'s are judged and recorded');
    // The poller does not queue them again while their head is unchanged.
    await service.poll();
    assert.deepEqual((await ledger.recentJobs()).filter((j) => j.kind === 'gate').map((j) => j.prNumber), []);
    host.prs.get(3)!.headSha = 'f'.repeat(40);
    await service.poll();
    assert.deepEqual((await ledger.recentJobs()).filter((j) => j.kind === 'gate').map((j) => j.prNumber), [3], 'a new commit is looked at again');
    service.stop();

    // prs: all, or a team factory, works on every PR.
    const all = new FactoryService({ ...cfg, projects: [{ ...p, prs: 'all' as const }] }, await memLedger(), { hostFor: () => host, classifier: () => null, log: () => {} });
    assert.equal(await all.ownsPr({ ...p, prs: 'all' }, 'alice', 3), true);
    const team = new FactoryService({ ...cfg, deployment: 'team' as const }, await memLedger(), { hostFor: () => host, classifier: () => null, log: () => {} });
    assert.equal(await team.ownsPr(p, 'alice', 3), true);
    // Without a known login it cannot tell, so it works on everything.
    const unknown = new FactoryService({ ...cfg, githubLogin: undefined, githubApp: { appId: 1, slug: 'my-bot', owner: 'acme', orgOwned: true } }, await memLedger(), { hostFor: () => host, classifier: () => null, log: () => {} });
    assert.equal(await unknown.ownsPr(p, 'alice', 3), true);
    const owner = new FactoryService({ ...cfg, githubLogin: undefined, githubApp: { appId: 1, slug: 'my-bot', owner: 'Mahmoud' } }, await memLedger(), { hostFor: () => host, classifier: () => null, log: () => {} });
    assert.equal(await owner.ownsPr(p, 'mahmoud', 1), true, 'the owner of a person-owned App is you');
    assert.equal(await owner.ownsPr(p, 'alice', 3), false);
  });

  it('retries failed jobs instead of losing them', async () => {
    const ledger = await memLedger();
    const host = hostWithPolicy(); // PR 9 does not exist → judge throws
    const service = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [project('web')] }, ledger, {
      hostFor: () => host, classifier: () => null, log: () => {},
    });
    await ledger.enqueue('web', 9, 'gate', 'test');
    await service.drain(1);
    await new Promise((r) => setTimeout(r, 20));
    const [job] = await ledger.recentJobs();
    assert.equal(job.status, 'queued');
    assert.equal(job.attempts, 1);
    assert.match(job.lastError ?? '', /no PR 9/);
    service.stop();
  });
});

// ---------------------------------------------------------------------------

describe('http server', () => {
  const secret = 'hook-secret';
  let base = '';
  let lockedBase = '';
  let servers: import('node:http').Server[] = [];
  let ledger: Ledger;

  before(async () => {
    ledger = await memLedger();
    const host = hostWithPolicy();
    host.prs.set(4, pr([file('docs/a.md')], { number: 4, title: 'Docs <b>bold</b>' }));
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web')] };
    const service = new FactoryService(cfg, ledger, { hostFor: () => host, classifier: () => null, log: () => {} });
    await service.judge(project('web'), 4);
    const listen = async (s: import('node:http').Server) => {
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      servers.push(s);
      return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    };
    base = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, webhookSecret: secret, service, dbKind: 'sqlite' }));
    lockedBase = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, dashboardPassword: 'pw', service, dbKind: 'sqlite' }));
  });
  after(() => servers.forEach((s) => s.close()));

  it('the JSON report API answers per project', async () => {
    const api = await (await fetch(base + '/api/projects/web/report')).json();
    assert.equal(api.decisions, 1);
    assert.equal((await fetch(base + '/api/projects/nope/report')).status, 404);
  });

  it('rejects unsigned webhooks and accepts signed ones', async () => {
    const payload = JSON.stringify({ action: 'opened', repository: { full_name: 'acme/web' }, pull_request: { number: 11 } });
    const headers = { 'Content-Type': 'application/json', 'X-GitHub-Event': 'pull_request' };
    let res = await fetch(base + '/webhook/github', { method: 'POST', headers, body: payload });
    assert.equal(res.status, 401);
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(payload).digest('hex');
    res = await fetch(base + '/webhook/github', { method: 'POST', headers: { ...headers, 'X-Hub-Signature-256': sig }, body: payload });
    assert.equal(res.status, 202);
    assert.equal((await res.json()).queued, 1);
    // A server with no secret refuses webhooks entirely.
    assert.equal((await fetch(lockedBase + '/webhook/github', { method: 'POST', body: '{}' })).status, 503);
  });


  it('the session cookie is HttpOnly and SameSite=Strict, and a forged one is refused', async () => {
    const login = (password: string) =>
      fetch(lockedBase + '/api/login', { method: 'POST', headers: { Origin: lockedBase, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
    assert.equal((await login('wrong')).status, 401);
    const ok = await login('pw');
    assert.equal(ok.status, 200);
    const cookie = ok.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    assert.equal((await fetch(lockedBase + '/api/projects', { headers: { Cookie: cookie.split(';')[0] } })).status, 200);
    // Signed with the fast hash of the password, as before scrypt: no longer accepted.
    const exp = String(Date.now() + 1e6);
    const oldKey = crypto.createHash('sha256').update('masna-session:pw').digest();
    const old = { Cookie: `fs_session=${exp}.${crypto.createHmac('sha256', oldKey).update(`s:${exp}`).digest('base64url')}` };
    assert.equal((await fetch(lockedBase + '/api/projects', { headers: old })).status, 401);
    // Several sign-ins at once each get their own answer.
    assert.deepEqual((await Promise.all(['pw', 'no', 'pw', ''].map(login))).map((r) => r.status), [200, 401, 200, 401]);
    const forged = { Cookie: `fs_session=${Date.now() + 1e6}.forged` };
    assert.equal((await fetch(lockedBase + '/api/projects', { headers: forged })).status, 401);
    const page = await fetch(lockedBase + '/', { redirect: 'manual', headers: forged });
    assert.equal(page.status, 303);
  });

});

describe('factory service: the pull requests Masna opens for its own setup', () => {
  it('gives the Rules page ones no agent review and no CI fix, unless they change more than that file', async () => {
    const host = hostWithPolicy();
    const prs: [number, string, string[]][] = [
      [1, 'masna/edit-policy', ['.masna/policy.yml']],
      [2, 'masna/edit-rules', ['MASNA.md']],
      [3, 'masna/edit-rules', ['MASNA.md', 'src/a.ts']],
      [4, 'masna/edit-policy', ['MASNA.md']],
    ];
    for (const [n, headRef, paths] of prs) host.prs.set(n, pr(paths.map((p) => file(p)), { number: n, headRef }));
    const p = project('web');
    const service = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [p] }, await memLedger(), { hostFor: () => host, classifier: () => null, log: () => {} });
    const reviewed: number[] = [];
    const ciFixed: number[] = [];
    service.tasks = { pipeline: { reviewOwnPr: async (_p: unknown, x: { number: number }) => void reviewed.push(x.number), onCi: async (_p: unknown, x: { number: number }) => void ciFixed.push(x.number) } } as any;
    for (const [n] of prs) await service.judge(p, n);
    assert.deepEqual([reviewed, ciFixed], [[3, 4], [3, 4]]);
  });
});
