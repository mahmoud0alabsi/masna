// Server-rendered dashboard pages. Plain HTML + CSS, no build step, no
// client script (the CSP forbids it): every value is escaped, every action is
// a POST form, every filter is a URL.
//
// Design: the verdict and its reason are the only loud things on a page.
// Every decision carries a "stamp" (commit / policy fingerprint) because the
// gate binds each verdict to exactly those two things.

import type { FactoryConfig, ProjectConfig } from './config.ts';
import type { Job, LedgerEvent, Outcome, Report, StoredDecision } from './ledger.ts';
import type { ProjectReport } from './outcomes.ts';
import type { ActivityEntry, PollStatus } from './service.ts';
import type { ChangedFile } from './types.ts';
import { ENFORCE_CSS } from './dashboard-enforce.ts';
import { COST_CSS } from './dashboard-cost.ts';

export const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Label and tone per verdict. The words carry the meaning; color only repeats it. */
const VERDICT: Record<string, [string, string]> = {
  would_auto_merge: ['Would auto-merge', 'ok'],
  needs_human: ['Needs review', 'warn'],
  blocked: ['CI failing', 'bad'],
  pending: ['Waiting for CI', 'muted'],
  not_ready: ['Not ready', 'muted'],
};

export const verdict = (v: string) => {
  const [label, tone] = VERDICT[v] ?? [v, 'muted'];
  return `<span class="verdict v-${tone}">${esc(label)}</span>`;
};
const tier = (t: string) => `<span class="tier t-${esc(t)}">${esc(t)}</span>`;
const stamp = (sha: string, policy: string) =>
  `<span class="stamp" title="Decided for commit ${esc(sha)} under policy ${esc(policy)}">${esc(sha.slice(0, 8))}<i>/</i>${esc(policy.slice(0, 8))}</span>`;

export function ago(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
export const when = (iso: string) => `<time datetime="${esc(iso)}" title="${esc(new Date(iso).toLocaleString('en-GB'))}">${esc(ago(iso))}</time>`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function outcomeText(o: Outcome | undefined, long = false): string {
  if (!o || o.state === 'open') {
    const bits = [];
    if (o?.approvals) bits.push(esc(plural(o.approvals, 'approval')));
    if (o?.changesRequested) bits.push(`<b class="bad">${esc(plural(o.changesRequested, 'change request'))}</b>`);
    return bits.length ? `Open: ${bits.join(', ')}` : long ? 'Still open, with no reviews yet.' : '<span class="dim">Open</span>';
  }
  const bits = [o.state === 'merged' ? 'Merged' : 'Closed'];
  if (o.approvals) bits.push(esc(plural(o.approvals, 'approval')));
  if (o.changesRequested) bits.push(`<b class="bad">${esc(plural(o.changesRequested, 'change request'))}</b>`);
  if (o.reverted) bits.push(`<b class="bad">reverted in #${esc(o.revertPr)}</b>`);
  return bits.join(', ');
}

/** The one reason worth a table cell. Tripwires first; then the rule that set the tier. */
function orderedReasons(d: StoredDecision): string {
  const rank = (r: string) => (/tripwire/i.test(r) ? 0 : /^size escalation|classifier|^llm/i.test(r) ? 1 : /^tier \w+ from/i.test(r) ? 3 : 2);
  return [...d.reasons]
    .sort((a, b) => rank(a) - rank(b))
    .map((r) => {
      if (/tripwire/i.test(r)) {
        const m = /^(content tripwire|tripwire) ([\w-]+)(.*)$/i.exec(r);
        return `<li class="trip-li"><b class="trip">${esc(m ? `Tripwire: ${m[2]}` : 'Tripwire')}</b>${esc(m ? m[3] : ` ${r}`)}</li>`;
      }
      if (/^tier \w+ from/i.test(r)) return `<li class="dim">Starting point: ${esc(r.replace(/^tier (\w+) from /, '$1 risk from '))}</li>`;
      return `<li>${esc(r)}</li>`;
    })
    .join('');
}

function headline(d: StoredDecision): string {
  if (d.tripwires.length) return `Tripwire: ${d.tripwires.map((t) => t.split(':')[0]).join(', ')}`;
  // The reason that set the final tier wins: an escalation explains more than the rule it overrode.
  const pick = (re: RegExp) => d.reasons.find((x) => re.test(x));
  const r = pick(/^content tripwire/i) ?? pick(/^size escalation/i) ?? pick(/^llm|AI classifier/i) ?? pick(/^tier \w+ from/i) ?? d.reasons[0] ?? '';
  return r.replace(/^tier (\w+) from /, '').replace(/\(rule ([^)]+)\)/, '— rule “$1”');
}

const isOpen = (o: Outcome | undefined) => !o || o.state === 'open';

/** A tripwire is the most serious reason there is: say so in words and weight, not only color. */
function reasonCell(d: StoredDecision): string {
  const h = headline(d);
  return h.startsWith('Tripwire: ') ? `<b class="trip">Tripwire</b> ${esc(h.slice(10))}` : esc(h);
}

/** Rows show the commit; the policy half appears only when it is not the current policy. */
function commitStamp(d: StoredDecision, currentPolicy: string): string {
  if (d.policyHash === currentPolicy) return `<span class="stamp" title="Decided for commit ${esc(d.headSha)}">${esc(d.headSha.slice(0, 8))}</span>`;
  return `${stamp(d.headSha, d.policyHash)} <span class="bad">older policy</span>`;
}

// ---------------------------------------------------------------------------

export interface ProjectHealth {
  poll?: PollStatus;
  readTokenSet: boolean;
  /** null when the project is not in advisory mode. */
  writeTokenSet: boolean | null;
  failedJobs: number;
  inFlight: number;
}

export interface PageCtx {
  cfg: FactoryConfig;
  dbKind: 'sqlite' | 'postgres';
  csrf: string;
  authed: boolean;
  passwordSet: boolean;
}

export function layout(ctx: PageCtx, title: string, body: string, opts: { refresh?: number; active?: string } = {}): string {
  const dep = `${ctx.cfg.deployment === 'team' ? 'Team' : 'Individual'} deployment, ${ctx.dbKind === 'postgres' ? 'Postgres' : 'SQLite'}`;
  const nav = (href: string, label: string, key: string) =>
    `<a href="${href}"${opts.active === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(title)} · Software Factory</title>${opts.refresh ? `<meta http-equiv="refresh" content="${opts.refresh}">` : ''}
<style>${CSS}${TASK_CSS}${ENFORCE_CSS}${COST_CSS}</style></head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap bar">
<a class="brand" href="/">Software Factory</a>
<nav aria-label="Main">${nav('/', 'Projects', 'projects')}${ctx.cfg.projects.some((p) => p.pipeline) ? nav('/tasks', 'Tasks', 'tasks') : ''}${nav('/activity', 'Activity', 'activity')}</nav>
<div class="right"><span class="dep" title="Where this factory keeps its ledger">${esc(dep)}</span>${
    ctx.passwordSet && ctx.authed
      ? `<form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(ctx.csrf)}"><button class="quiet">Sign out</button></form>`
      : ''
  }</div></div></header>
<main id="main" class="wrap">${body}</main>
</body></html>`;
}

export const post = (ctx: PageCtx, action: string, label: string, opts: { cls?: string; aria?: string } = {}) =>
  `<form method="post" action="${esc(action)}" class="inline"><input type="hidden" name="csrf" value="${esc(ctx.csrf)}"><button class="${opts.cls ?? ''}"${opts.aria ? ` aria-label="${esc(opts.aria)}"` : ''}>${esc(label)}</button></form>`;

function modeLine(p: ProjectConfig): string {
  if (p.mode === 'enforce') return `<span class="mode m-enforce">Enforce</span> posts the required <code>software-factory/gate</code> check and merges what passes. See Enforcement below.`;
  return p.mode === 'advisory'
    ? `<span class="mode m-advisory">Advisory</span> posts each verdict on the PR as a ${p.advisoryChannel === 'comment' ? 'comment' : 'neutral check run'}. It never blocks or merges.`
    : `<span class="mode">Observe</span> records verdicts here only. Nothing is posted to GitHub.`;
}

/** Problems a person must fix, each with its cause and the next step. Empty when healthy. */
function problems(p: ProjectConfig, h: ProjectHealth): string[] {
  const out: string[] = [];
  if (h.poll && !h.poll.ok) {
    const auth = /GitHub 40[13]/.test(h.poll.error ?? '');
    out.push(
      `Could not read ${esc(p.repo)} from GitHub ${when(h.poll.at)}: <code>${esc((h.poll.error ?? '').replace(/:\s*\{[\s\S]*$/, '').slice(0, 160))}</code>. ${
        auth ? `Check that <code>${esc(p.tokenEnv)}</code> holds a valid token with read access to this repo.` : 'The factory will try again on the next poll.'
      } Verdicts below may be out of date.`,
    );
  }
  if (!h.readTokenSet) out.push(`<code>${esc(p.tokenEnv)}</code> is not set, so GitHub is read without a token: public repos only, 60 requests an hour.`);
  if (h.writeTokenSet === false) out.push(`Advisory mode is on but <code>${esc(p.writeTokenEnv ?? '')}</code> is not set, so nothing is being posted to PRs.`);
  if (h.failedJobs) out.push(`${esc(plural(h.failedJobs, 'job'))} gave up after 5 tries. <a href="/activity#failed">See the errors</a>.`);
  return out;
}

const problemBlock = (list: string[]) =>
  list.length ? `<div class="problems" role="alert"><ul>${list.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : '';

function checkedLine(h: ProjectHealth): string {
  if (!h.poll) return 'Not checked since the service started.';
  if (!h.poll.ok) return `Last check failed ${when(h.poll.at)}.`;
  return `Checked GitHub ${when(h.poll.at)}: ${esc(plural(h.poll.openPrs ?? 0, 'open PR'))}.`;
}

function graduationRows(report: ProjectReport): string {
  return report.tiers
    .map((t) => {
      const pct = Math.min(100, Math.round((t.settled / 30) * 100));
      const trouble = t.objections + t.reverts;
      return `<div class="grad">
        <div class="g-name">${tier(t.tier)} tier</div>
        <div class="meter" role="img" aria-label="${t.settled} of 30 settled"><i style="width:${pct}%"${trouble ? ' class="hurt"' : ''}></i></div>
        <div class="g-num"><b>${t.settled}</b> of 30 settled</div>
        <div class="g-trouble${trouble ? ' bad' : ''}">${esc(plural(t.objections, 'objection'))}, ${esc(plural(t.reverts, 'revert'))}</div>
        <div class="g-state">${t.graduates ? '<b class="ok">Ready to auto-merge</b>' : /settled PRs/.test(t.why) ? 'Not yet' : `<span class="bad">${esc(t.why.replace(/^\w/, (c) => c.toUpperCase()))}</span>`}</div>
      </div>`;
    })
    .join('');
}

// ---------------------------------------------------------------------------

export function overviewPage(
  ctx: PageCtx,
  data: {
    projects: { p: ProjectConfig; decisions: StoredDecision[]; outcomes: Map<string, Outcome>; report: ProjectReport; health: ProjectHealth }[];
    jobs: Record<string, number>;
    pollSeconds: number;
    /** Phase 3: the enforcement banner (already rendered). */
    enforceHtml?: string;
    /** Phase 4a: this month's spend (already rendered). */
    costHtml?: string;
  },
): string {
  const inFlight = (data.jobs.queued ?? 0) + (data.jobs.running ?? 0);
  const sections = data.projects.length
    ? data.projects
        .map(({ p, decisions, outcomes, report, health }) => {
          const open = decisions.filter((d) => isOpen(outcomes.get(`${p.id}#${d.prNumber}`)));
          const by = (v: string) => open.filter((d) => d.verdict === v);
          const review = by('needs_human');
          const counts: [string, number, string][] = [
            ['needs_human', review.length, 'need review'],
            ['would_auto_merge', by('would_auto_merge').length, 'would auto-merge'],
            ['blocked', by('blocked').length, 'CI failing'],
            ['pending', by('pending').length, 'waiting for CI'],
          ];
          const queue = review
            .slice(0, 5)
            .map(
              (d) => `<li><a href="/projects/${esc(p.id)}/prs/${d.prNumber}"><span class="num">#${d.prNumber}</span> ${esc(d.title)}</a>
                <span class="why">${tier(d.finalTier)} · ${reasonCell(d)}</span></li>`,
            )
            .join('');
          return `<section class="proj" aria-labelledby="p-${esc(p.id)}">
            <div class="proj-h"><h2 id="p-${esc(p.id)}"><a href="/projects/${esc(p.id)}">${esc(p.id)}</a></h2>
              <span class="repo">${esc(p.repo)}</span><span class="mode${p.mode === 'observe' ? '' : ` m-${p.mode}`}">${esc(p.mode[0].toUpperCase() + p.mode.slice(1))}</span></div>
            ${problemBlock(problems(p, health))}
            <p class="counts">${counts
              .filter(([, n], i) => n > 0 || i < 3)
              .map(([f, n, label]) => `<a href="/projects/${esc(p.id)}?filter=${f}" class="count${f === 'needs_human' && n ? ' hot' : ''}"><b>${n}</b> ${label}</a>`)
              .join('')}</p>
            ${
              review.length
                ? `<h3>Waiting for review</h3><ol class="queue">${queue}</ol>${review.length > 5 ? `<p><a href="/projects/${esc(p.id)}?filter=needs_human">Show all ${review.length}</a></p>` : ''}`
                : `<p class="dim">Nothing waits for review.</p>`
            }
            <p class="foot dim">${checkedLine(health)} Low tier ${report.tiers[0]?.settled ?? 0} of 30 settled towards auto-merge.</p>
          </section>`;
        })
        .join('')
    : `<section class="empty"><h2>No projects yet</h2><p>Register a repository, then restart <code>factory serve</code>:</p><pre>factory project add my-app --repo org/my-app --token-env MY_APP_GITHUB_TOKEN</pre></section>`;
  const status = inFlight
    ? `Checking ${esc(plural(inFlight, 'PR'))}. This page refreshes until done.`
    : `Idle. ${data.pollSeconds ? `Polls GitHub every ${data.pollSeconds}s.` : 'Polling is off; webhooks only.'}${data.jobs.failed ? ` <a href="/activity#failed" class="bad">${esc(plural(data.jobs.failed, 'failed job'))}</a>` : ''}`;
  const body = `<div class="page-h"><h1>Projects</h1><div class="act"><p class="dim">${status}</p>${post(ctx, '/poll', 'Check all now')}</div></div>${data.enforceHtml ?? ''}${sections}${data.costHtml ?? ''}`;
  return layout(ctx, 'Projects', body, { refresh: inFlight ? 5 : undefined, active: 'projects' });
}

export function projectPage(
  ctx: PageCtx,
  data: { p: ProjectConfig; decisions: StoredDecision[]; outcomes: Map<string, Outcome>; report: ProjectReport; filter: string; health: ProjectHealth; enforceHtml?: string; costHtml?: string; revertsHtml?: string },
): string {
  const { p, outcomes, report, health } = data;
  const open = data.decisions.filter((d) => isOpen(outcomes.get(`${p.id}#${d.prNumber}`)));
  const count = (f: string) => (f === 'all' ? data.decisions.length : f === 'open' ? open.length : open.filter((d) => d.verdict === f).length);
  const filters: [string, string][] = [['open', 'Open'], ['needs_human', 'Needs review'], ['would_auto_merge', 'Would auto-merge'], ['blocked', 'CI failing'], ['all', 'All']];
  const rows = data.filter === 'all' ? data.decisions : data.filter === 'open' ? open : open.filter((d) => d.verdict === data.filter);
  const currentPolicy = data.decisions[0]?.policyHash ?? '';
  const showOutcome = rows.some((d) => {
    const o = outcomes.get(`${p.id}#${d.prNumber}`);
    return o && (o.state !== 'open' || o.approvals || o.changesRequested);
  });
  const table = rows.length
    ? `<table class="prs"><thead><tr><th scope="col">Pull request</th><th scope="col">Verdict</th><th scope="col">Tier</th><th scope="col">Reason</th>${showOutcome ? '<th scope="col">Outcome</th>' : ''}<th scope="col">Decided for</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>${rows
        .map((d) => {
          const o = outcomes.get(`${p.id}#${d.prNumber}`);
          return `<tr class="${d.verdict === 'needs_human' ? 'r-review' : ''}">
          <td class="c-title"><a href="/projects/${esc(p.id)}/prs/${d.prNumber}"><span class="num">#${d.prNumber}</span> ${esc(d.title)}</a><span class="by">${esc(d.author)}</span></td>
          <td class="c-verdict">${verdict(d.verdict)}</td><td class="c-tier">${tier(d.finalTier)}</td><td class="c-why">${reasonCell(d)}</td>
          ${showOutcome ? `<td class="c-out">${outcomeText(o)}</td>` : ''}<td class="c-when">${commitStamp(d, currentPolicy)} ${when(d.createdAt)}</td>
          <td class="c-act">${isOpen(o) ? post(ctx, `/projects/${p.id}/prs/${d.prNumber}/rejudge`, 'Re-check', { cls: 'quiet', aria: `Re-check #${d.prNumber}` }) : ''}</td></tr>`;
        })
        .join('')}</tbody></table>`
    : `<p class="empty-row">No ${data.filter === 'all' ? '' : 'open '}pull requests ${data.filter === 'open' || data.filter === 'all' ? 'judged yet' : 'with this verdict'}.</p>`;
  const body = `<p class="crumbs"><a href="/">Projects</a> <span aria-hidden="true">/</span> ${esc(p.id)}</p>
    <div class="page-h"><div><h1>${esc(p.id)}</h1><p class="sub"><a href="https://github.com/${esc(p.repo)}">${esc(p.repo)}</a></p></div>
      <div class="act"><p class="dim">${health.inFlight ? `Checking ${esc(plural(health.inFlight, 'PR'))}…` : checkedLine(health)}</p>${post(ctx, `/projects/${p.id}/poll`, 'Check now')}</div></div>
    <p class="mode-line">${modeLine(p)}</p>
    ${problemBlock(problems(p, health))}
    <section aria-labelledby="prs-h"><div class="sec-h"><h2 id="prs-h">Pull requests</h2>
      <nav class="filters" aria-label="Filter by verdict">${filters
        .map(([k, label]) => `<a href="?filter=${k}"${data.filter === k ? ' aria-current="true"' : ''}>${label} <span class="n">${count(k)}</span></a>`)
        .join('')}</nav></div>${table}</section>
    ${data.enforceHtml ?? ''}
    ${data.revertsHtml ?? ''}
    ${data.costHtml ?? ''}
    <section aria-labelledby="grad-h"><h2 id="grad-h">Towards real auto-merge</h2>
      <p class="dim">The gate only decides in shadow until a tier has 30 settled PRs it would have merged, with no reverts and at most 1.5% of them drawing a change request. ${
        report.missedAutomation ? `${esc(plural(report.missedAutomation, 'PR'))} went to review and merged untouched: candidates for a looser rule.` : ''
      }</p>
      <div class="grads">${graduationRows(report)}</div></section>
    <p class="policy dim">Current policy <span class="stamp">${esc((data.decisions[0]?.policyHash ?? '').slice(0, 8) || 'none')}</span> read from <code>${esc(data.decisions[0]?.policySource ?? p.localPolicy ?? p.policyPath)}</code>.</p>`;
  return layout(ctx, p.id, body, { refresh: health.inFlight ? 5 : undefined, active: 'projects' });
}

export function prPage(
  ctx: PageCtx,
  data: { p: ProjectConfig; history: StoredDecision[]; files: ChangedFile[]; outcome?: Outcome; report: Report | null; inFlight: boolean; afterHtml?: string },
): string {
  const { p, history } = data;
  const d = history[0];
  const llm = d.llm
    ? `<p>${tier(d.llm.tier)} ${esc(d.llm.summary)}</p>${d.llm.error ? `<p class="bad">${esc(d.llm.error)}</p>` : ''}${
        d.llm.concerns.length ? `<ul>${d.llm.concerns.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''
      }<p class="dim">${esc(d.llm.model ?? '')}. It can raise the tier, never lower it.</p>`
    : `<p class="dim">${
        d.tripwires.length
          ? 'Skipped: a tripwire already sent this PR to review.'
          : d.deterministicTier === 'high'
            ? 'Skipped: the rules already rated this high risk.'
            : 'Not run: the policy has it off, or no team API key is set.'
      }</p>`;
  const files = data.files
    .map(
      (f) => `<tr><td class="path">${f.previousPath ? `${esc(f.previousPath)} → ` : ''}${esc(f.path)}</td><td class="dim">${esc(f.status)}</td><td class="n add">+${f.additions}</td><td class="n del">−${f.deletions}</td></tr>`,
    )
    .join('');
  const hist = history
    .map((h) => `<tr><td>${stamp(h.headSha, h.policyHash)}</td><td>${verdict(h.verdict)}</td><td>${tier(h.finalTier)}</td><td class="dim">${when(h.createdAt)}</td></tr>`)
    .join('');
  const posted =
    p.mode !== 'advisory'
      ? `Observe mode: nothing was posted to GitHub.`
      : data.report
        ? `Posted as a ${data.report.channel === 'comment' ? `<a href="${esc(d.url)}#issuecomment-${esc(data.report.externalId)}">comment on the PR</a>` : `<a href="${esc(d.url)}/checks">check run</a>`} for commit ${esc(data.report.headSha.slice(0, 8))}, ${when(data.report.postedAt)}.`
        : `Not posted yet.`;
  const body = `<p class="crumbs"><a href="/">Projects</a> <span aria-hidden="true">/</span> <a href="/projects/${esc(p.id)}">${esc(p.id)}</a> <span aria-hidden="true">/</span> #${d.prNumber}</p>
    <div class="page-h"><div><h1><span class="num">#${d.prNumber}</span> ${esc(d.title)}</h1>
      <p class="sub">by ${esc(d.author)}. <a href="${esc(d.url)}">View on GitHub</a></p></div>
      <div class="act">${data.inFlight ? '<p class="dim">Re-checking…</p>' : ''}${post(ctx, `/projects/${p.id}/prs/${d.prNumber}/rejudge`, 'Re-check now')}</div></div>
    <section class="decision d-${(VERDICT[d.verdict] ?? ['', 'muted'])[1]}" aria-labelledby="dec-h">
      <h2 id="dec-h">${verdict(d.verdict)} <span class="at">${tier(d.finalTier)} risk${d.llm ? ` <span class="dim">(rules said ${esc(d.deterministicTier)}, AI said ${esc(d.llm.tier)})</span>` : ''}</span></h2>
      <ul class="reasons">${orderedReasons(d)}</ul>
      <p class="dim">${stamp(d.headSha, d.policyHash)} Decided ${when(d.createdAt)} under <code>${esc(d.policySource)}</code>.</p>
    </section>
    <div class="cols">
      <section aria-labelledby="out-h"><h2 id="out-h">What happened</h2><p>${outcomeText(data.outcome, true)}</p><p class="dim">${posted}</p></section>
      <section aria-labelledby="ai-h"><h2 id="ai-h">AI classifier</h2>${llm}</section>
    </div>
    ${data.afterHtml ?? ''}
    <section aria-labelledby="files-h"><h2 id="files-h">Changed files <span class="dim">${data.files.length}</span></h2><table class="files"><tbody>${files}</tbody></table></section>
    <section aria-labelledby="hist-h"><h2 id="hist-h">Decisions for this PR</h2><p class="dim">A new decision is recorded when the commit or the policy changes.</p>
      <table class="hist"><thead><tr><th scope="col">Commit / policy</th><th scope="col">Verdict</th><th scope="col">Tier</th><th scope="col">Decided</th></tr></thead><tbody>${hist}</tbody></table></section>`;
  return layout(ctx, `#${d.prNumber} ${d.title}`, body, { refresh: data.inFlight ? 4 : undefined, active: 'projects' });
}

export function activityPage(
  ctx: PageCtx,
  data: { events: LedgerEvent[]; jobs: Job[]; activity: ActivityEntry[]; verify: { ok: boolean; events: number; brokenAt?: number } },
): string {
  const v = data.verify.ok
    ? `<p class="ledger ok">Ledger intact. All ${data.verify.events} events re-hashed and the chain matches.</p>`
    : `<p class="ledger bad" role="alert">Ledger tampered with: the hash chain breaks at event ${data.verify.brokenAt} of ${data.verify.events}. Restore the database from a backup and find out who had write access.</p>`;
  const prLink = (project: string, pr: unknown) => (pr ? `<a href="/projects/${esc(project)}/prs/${esc(pr)}" class="pr">#${esc(pr)}</a>` : '');
  const evWhat = (e: LedgerEvent) => {
    const pl = e.payload ?? {};
    if (e.type === 'gate.decision') return `Decided ${verdict(pl.verdict)} ${tier(pl.final_tier)}`;
    if (e.type === 'pr.outcome') {
      const text = esc(`PR ${pl.state}${pl.changesRequested ? `, ${plural(pl.changesRequested, 'change request')}` : ''}${pl.reverted ? ', reverted' : ''}`);
      return pl.state === 'open' && !pl.changesRequested ? `<span class="dim">${text}</span>` : `<b${pl.reverted || pl.changesRequested ? ' class="bad"' : ''}>${text}</b>`;
    }
    if (e.type === 'report.posted') return `Posted ${verdict(pl.verdict)} as a ${esc(pl.channel === 'comment' ? 'comment' : 'check run')}`;
    return esc(e.type);
  };
  const failed = data.jobs.filter((j) => j.status === 'failed');
  const live = data.jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  const done = data.jobs.filter((j) => j.status === 'done');
  const jobRows = (list: Job[], showErr: boolean) =>
    `<table class="jobs"><thead><tr><th scope="col">PR</th><th scope="col">Job</th><th scope="col">Why</th><th scope="col">Tries</th>${showErr ? '<th scope="col">Last error</th>' : ''}</tr></thead><tbody>${list
      .map(
        (j) => `<tr><td>${esc(j.project)} ${prLink(j.project, j.prNumber)}</td><td>${j.kind === 'gate' ? 'Judge' : 'Sync outcome'}${j.status === 'running' ? ' <span class="dim">(running)</span>' : ''}</td>
        <td class="dim">${esc(j.reason)}</td><td class="n">${j.attempts}</td>${showErr ? `<td class="bad err">${esc(j.lastError ?? '')}</td>` : ''}</tr>`,
      )
      .join('')}</tbody></table>`;
  const body = `<div class="page-h"><h1>Activity</h1></div>${v}
    ${failed.length ? `<section id="failed" aria-labelledby="failed-h"><h2 id="failed-h" class="bad">Failed jobs <span class="dim">${failed.length}</span></h2><p class="dim">These gave up after 5 tries. Fix the cause, then use Re-check on the PR.</p>${jobRows(failed, true)}</section>` : ''}
    ${live.length ? `<section aria-labelledby="live-h"><h2 id="live-h">In the queue <span class="dim">${live.length}</span></h2>${jobRows(live, true)}</section>` : ''}
    <section aria-labelledby="ev-h"><h2 id="ev-h">Ledger</h2><p class="dim">Every decision, outcome and posted verdict, newest first. Each event's hash covers the one before it.</p>
      <table class="events"><thead><tr><th scope="col">When</th><th scope="col">PR</th><th scope="col">What</th><th scope="col">Hash</th></tr></thead><tbody>${data.events
        .map((e) => `<tr><td class="dim">${when(e.ts)}</td><td>${esc(e.project)} ${prLink(e.project, e.payload?.pr ?? e.payload?.prNumber)}</td><td>${evWhat(e)}</td><td><code title="${esc(e.hash)}">${esc(e.hash.slice(0, 10))}</code></td></tr>`)
        .join('')}</tbody></table></section>
    ${done.length ? `<details><summary>Finished jobs (${done.length})</summary>${jobRows(done, false)}</details>` : ''}
    ${data.activity.length ? `<details><summary>This process's log (${Math.min(data.activity.length, 50)})</summary><ul class="log">${data.activity
      .slice(0, 50)
      .map((a) => `<li><span class="dim">${when(a.ts)}</span> ${esc(a.project)} ${prLink(a.project, a.pr)} ${esc(a.message)}</li>`)
      .join('')}</ul></details>` : ''}`;
  return layout(ctx, 'Activity', body, { refresh: live.length ? 5 : undefined, active: 'activity' });
}

export const TASK_CSS = `
.btn{display:inline-block;font:inherit;font-size:14px;font-weight:600;padding:7px 14px;border-radius:6px;background:var(--accent);color:var(--on-accent);border:0;cursor:pointer}
.btn:not(:hover){text-decoration:none}
.field{display:flex;flex-direction:column;gap:6px;margin:0 0 14px;max-width:720px}.field label{font-weight:600}.field .hint{font-size:13px;color:var(--dim)}
.field input,.field select,.field textarea{font:inherit;font-size:16px;padding:9px 11px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink)}
.field textarea{min-height:140px;resize:vertical}
.tasks{list-style:none;margin:0;padding:0;background:var(--surface);border:1px solid var(--line);border-radius:8px}
.tasks li{display:flex;gap:4px 16px;flex-wrap:wrap;justify-content:space-between;align-items:baseline;padding:12px 16px}.tasks li+li{border-top:1px solid var(--line)}
.tasks .t-title{font-weight:550}.tasks .t-meta{font-size:13px;color:var(--dim)}
.state{display:inline-block;font-weight:650;font-size:13px;padding:2px 8px;border-radius:4px;white-space:nowrap}
.plan{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:14px 16px;margin:8px 0;max-height:70vh;overflow:auto}
.approve{overflow-wrap:anywhere;background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--warn);border-radius:8px;padding:16px 20px;margin:16px 0}
.approve .row{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start}
.approve details{flex:1 1 320px}.approve summary{cursor:pointer;padding:7px 0;font-weight:600;color:var(--link)}
.findings li{margin:4px 0}.sev-blocking{color:var(--bad);font-weight:650}.sev-minor{color:var(--dim)}
`;

export function loginPage(error?: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Sign in · Software Factory</title><style>${CSS}</style></head>
<body class="center"><main><form method="post" action="/login" class="login"><h1>Software Factory</h1>
<label for="pw">Team dashboard password</label>
${error ? `<p class="bad" id="pw-err">${esc(error)} Ask whoever runs the factory for the current one.</p>` : ''}<input id="pw" type="password" name="password" autofocus required autocomplete="current-password"${error ? ' aria-describedby="pw-err"' : ''}><button>Sign in</button></form></main></body></html>`;
}

export function messagePage(ctx: PageCtx, title: string, msg: string): string {
  return layout(ctx, title, `<h1>${esc(title)}</h1><p>${esc(msg)}</p><p><a href="/">Back to projects</a></p>`);
}

const CSS = `
:root{--bg:#f6f5f2;--surface:#fff;--ink:#1c1d20;--dim:#5d6169;--line:#dedcd6;--accent:#2f4fc7;--on-accent:#fff;--link:#2f4fc7;
--ok:#126b3c;--ok-bg:#e2f1e8;--warn:#8a4b00;--warn-bg:#fbecd2;--bad:#ad2216;--bad-bg:#fbe6e3;--muted-bg:#ebeae6;--focus:#2f4fc7}
@media (prefers-color-scheme:dark){:root{--bg:#131416;--surface:#1b1c1f;--ink:#e8e8e6;--dim:#a2a5ab;--line:#2e3034;--accent:#4a62d8;--on-accent:#fff;--link:#9db0ff;
--ok:#5fd39a;--ok-bg:#14291e;--warn:#f2b45a;--warn-bg:#2d2312;--bad:#ff8a80;--bad-bg:#351a18;--muted-bg:#25272b;--focus:#9db0ff}}
*{box-sizing:border-box}
body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink);-webkit-text-size-adjust:100%}
a{color:var(--link);text-underline-offset:2px}a:not(:hover){text-decoration:none}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:3px}
.skip{position:absolute;left:-999px;top:8px;background:var(--surface);padding:8px 12px;z-index:9}.skip:focus{left:8px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.wrap{max-width:1200px;margin:0 auto;padding:0 24px}
.top{background:var(--surface);border-bottom:1px solid var(--line)}
.bar{display:flex;align-items:center;gap:8px 20px;min-height:52px;flex-wrap:wrap}
.brand{font-weight:700;color:var(--ink);padding:8px 0}
.top nav{display:flex;gap:4px}.top nav a{color:var(--dim);padding:8px 10px;border-radius:6px}
.top nav a[aria-current]{color:var(--ink);background:var(--muted-bg)}.top nav a:hover{color:var(--ink)}
.right{margin-left:auto;display:flex;gap:12px;align-items:center}.dep{font-size:13px;color:var(--dim)}
main{padding:24px 24px 64px}
h1{font-size:24px;line-height:1.25;margin:0;letter-spacing:-.01em}
h2{font-size:17px;margin:0 0 8px}h3{font-size:14px;margin:16px 0 6px;color:var(--dim);font-weight:600}
p{margin:0 0 8px}code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace}
.dim{color:var(--dim)}.ok{color:var(--ok)}.bad{color:var(--bad)}
.page-h{display:flex;justify-content:space-between;align-items:flex-start;gap:12px 24px;margin:4px 0 16px;flex-wrap:wrap}
.page-h .act{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.page-h .act p{margin:0}
.sub{margin:4px 0 0;color:var(--dim)}.crumbs{font-size:14px;margin:0 0 4px}.crumbs a{display:inline-block;padding:3px 0}
.num{color:var(--dim);font-variant-numeric:tabular-nums}
section{margin-top:32px}
button{font:inherit;font-size:14px;font-weight:600;min-height:36px;padding:6px 14px;border-radius:6px;border:1px solid var(--accent);background:var(--accent);color:var(--on-accent);cursor:pointer;white-space:nowrap}
button:hover{filter:brightness(1.08)}button:active{transform:translateY(1px)}
button.quiet{background:transparent;color:var(--link);border-color:var(--line);font-weight:500;min-height:32px;padding:4px 10px}
button.quiet:hover{border-color:var(--link)}
form.inline{display:inline}
/* verdict: the loud thing */
.verdict{display:inline-block;font-weight:650;font-size:13px;padding:2px 8px;border-radius:4px;white-space:nowrap}
.v-ok{color:var(--ok);background:var(--ok-bg)}.v-warn{color:var(--warn);background:var(--warn-bg)}.v-bad{color:var(--bad);background:var(--bad-bg)}.v-muted{color:var(--dim);background:var(--muted-bg)}
.tier{font-size:13px;text-transform:capitalize;color:var(--dim)}.t-high{color:var(--ink);font-weight:650}
.trip{color:var(--bad);font-weight:650}.trip-li{list-style:none;margin-left:-20px}
/* signature: the decision stamp */
.stamp{display:inline-block;font:12px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dim);border:1px solid var(--line);border-radius:3px;padding:2px 5px;white-space:nowrap}
.stamp i{font-style:normal;margin:0 2px}
.mode{font-size:13px;font-weight:600;color:var(--dim)}.m-advisory{color:var(--warn)}.m-enforce{color:var(--ok)}
.mode-line{color:var(--dim);margin-top:-6px}.mode-line .mode{margin-right:4px}
.problems{background:var(--bad-bg);color:var(--ink);border-left:3px solid var(--bad);padding:10px 14px;margin:12px 0;border-radius:0 6px 6px 0}
.problems ul{margin:0;padding-left:18px}.problems code{overflow-wrap:anywhere}.problems li+li{margin-top:4px}
/* overview */
.proj{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:18px 20px;margin-top:16px}
.proj-h{display:flex;align-items:baseline;gap:6px 14px;flex-wrap:wrap}.proj-h h2{font-size:20px;margin:0}.proj-h h2 a{color:var(--ink)}
.repo{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dim)}
.counts{display:flex;gap:6px 24px;flex-wrap:wrap;margin:14px 0 4px}
.count{color:var(--dim);padding:4px 0}.count b{font-size:22px;color:var(--ink);font-variant-numeric:tabular-nums;margin-right:4px}
.count.hot b{color:var(--warn)}
.queue{list-style:none;margin:0;padding:0}.queue li{display:flex;gap:4px 16px;flex-wrap:wrap;justify-content:space-between;padding:8px 0;border-top:1px solid var(--line)}
.queue .why{color:var(--dim);font-size:14px}.foot{font-size:13px;margin:12px 0 0}
/* tables */
table{width:100%;border-collapse:collapse;background:var(--surface);border:1px solid var(--line);border-radius:8px;overflow:hidden}
th{text-align:left;font-size:13px;font-weight:600;color:var(--dim);padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top}tbody tr:last-child td{border-bottom:0}
td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.add{color:var(--ok)}.del{color:var(--bad)}
td.path{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all}
.prs .c-title a{font-weight:550}.prs .by{display:block;font-size:13px;color:var(--dim)}
.prs .c-why{font-size:14px;min-width:220px;max-width:380px;overflow-wrap:normal}.prs .c-title{max-width:340px}.prs .c-out{font-size:14px}.prs .c-when{font-size:13px;color:var(--dim);white-space:nowrap}
.prs .c-when .stamp{margin-right:6px}
.prs tr.r-review td:first-child{box-shadow:inset 3px 0 var(--warn)}
.sec-h{display:flex;justify-content:space-between;align-items:center;gap:8px 16px;flex-wrap:wrap;margin-bottom:10px}.sec-h h2{margin:0}
.filters{display:flex;gap:2px;flex-wrap:nowrap;overflow-x:auto;max-width:100%;background:var(--muted-bg);padding:3px;border-radius:7px}
.filters a{white-space:nowrap;padding:5px 10px;border-radius:5px;color:var(--dim);font-size:14px}.filters a[aria-current]{background:var(--surface);color:var(--ink);font-weight:600}
.filters .n{font-variant-numeric:tabular-nums}
.empty-row{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:24px;text-align:center;color:var(--dim)}
.grads{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:4px 16px}
.grad{display:grid;grid-template-columns:110px minmax(80px,1fr) 120px 170px minmax(90px,.8fr);gap:6px 16px;align-items:center;padding:10px 0;font-size:14px}
.grad+.grad{border-top:1px solid var(--line)}.g-num b{font-variant-numeric:tabular-nums}.g-state{color:var(--dim)}
.meter{height:8px;background:var(--muted-bg);border-radius:4px;overflow:hidden}.meter i{display:block;height:100%;background:var(--ok)}.meter i.hurt{background:var(--bad)}
.policy{margin-top:24px;font-size:13px}
/* PR page */
.decision{background:var(--surface);border:1px solid var(--line);border-left-width:4px;border-radius:8px;padding:16px 20px;margin-top:8px}
.d-ok{border-left-color:var(--ok)}.d-warn{border-left-color:var(--warn)}.d-bad{border-left-color:var(--bad)}
.decision h2{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;font-size:16px}.decision .verdict{font-size:15px}.decision .at{font-weight:400}
.reasons{margin:8px 0 12px;padding-left:20px}.reasons li{margin:3px 0}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:0 32px}
/* activity */
.ledger{font-weight:600;margin-bottom:0}.ledger.bad{background:var(--bad-bg);padding:10px 14px;border-radius:6px}
.events .pr,.jobs .pr{display:inline-block;padding:2px 4px;min-width:24px}td.err{font-size:13px;max-width:420px}
details{margin-top:24px}summary{cursor:pointer;padding:6px 0;font-weight:600;color:var(--dim)}details table{margin-top:8px}
.shots{display:flex;flex-wrap:wrap;gap:12px;margin:8px 0}.shots figure{margin:0}.shots img{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:6px}.shots figcaption{font-size:13px;margin-top:4px}
.log{list-style:none;padding:0;margin:8px 0;font-size:14px}.log li{padding:4px 0;border-bottom:1px solid var(--line)}
pre{background:var(--muted-bg);padding:10px;border-radius:6px;overflow:auto;font-size:13px}
.empty{margin-top:24px}
body.center{display:grid;place-items:center;min-height:100vh;padding:16px}
.login{width:min(340px,100%);display:flex;flex-direction:column;gap:10px}.login h1{margin-bottom:8px}
.login input{font:inherit;font-size:16px;padding:9px 11px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink)}
@media (max-width:940px){
 .prs,.prs tbody,.prs tr,.prs td{display:block;border:0}.prs thead{display:none}
 .prs{border:1px solid var(--line)}
 .prs tr{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:12px 14px;border-bottom:1px solid var(--line)}
 .prs tr:last-child{border-bottom:0}.prs td{padding:0}
 .prs .c-title{flex-basis:100%}.prs .c-why{flex-basis:100%;max-width:none;color:var(--dim)}
 .prs .c-when{order:5}.prs .c-act{order:6;margin-left:auto}.prs .c-why{order:4;min-width:0}.prs .c-verdict{order:2}.prs .c-tier{order:3}
 .prs tr.r-review td:first-child{box-shadow:none}.prs tr.r-review{box-shadow:inset 3px 0 var(--warn)}
}
@media (max-width:760px){
 .wrap,main{padding-left:16px;padding-right:16px}.dep{display:none}
 .jobs{display:block;overflow-x:auto}
 .hist th:nth-child(3),.hist td:nth-child(3),.files td:nth-child(2){display:none}
 .hist th,.hist td{padding:8px;white-space:normal}
 td.path{word-break:normal;overflow-wrap:anywhere}
 .grad{grid-template-columns:1fr auto;gap:4px 12px}.grad .meter{grid-column:1/-1;order:3}.g-trouble,.g-state{grid-column:1/-1;order:4}
 .events td:last-child,.events th:last-child{display:none}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;
