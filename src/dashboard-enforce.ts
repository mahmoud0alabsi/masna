// Dashboard: the Enforcement panel on a project page, and the banner on the overview.

import type { EnforceSettings, ProjectConfig } from './config.ts';
import { esc, plural, post, when, type PageCtx } from './dashboard.ts';
import type { DropBack, KillState } from './enforce/state.ts';
import type { LedgerEvent } from './ledger.ts';
import type { TierStats } from './outcomes.ts';

export interface EnforceView {
  p: ProjectConfig;
  settings: EnforceSettings;
  tiers: TierStats[];
  on: Set<string>;
  killed: KillState;
  /** What the repo policy allows per tier; null when the policy could not be read. */
  policyAuto: Record<'low' | 'medium', 'auto' | 'human'> | null;
  /** Branch-rule mismatches; null when the rules were not read (project not enforcing). */
  problems: string[] | null;
  rulesError?: string;
  dropBacks: DropBack[];
  recent: LedgerEvent[];
}

/** GitHub errors carry a JSON body; the status line is what a person needs. */
const shortError = (m: string) => m.replace(/:\s*\{[\s\S]*$/, '').slice(0, 160);

const TIER_NAME: Record<string, string> = { low: 'Low risk', medium: 'Medium risk' };
const STYLE: Record<string, string> = { gate: 'Gate style (the factory merges)', reviews: 'Reviews style (GitHub auto-merge)' };

/** A small form with hidden fields and one button. */
function act(ctx: PageCtx, action: string, fields: Record<string, string>, label: string, cls = ''): string {
  const hidden = Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  return `<form method="post" action="${esc(action)}" class="inline"><input type="hidden" name="csrf" value="${esc(ctx.csrf)}">${hidden}<button class="${esc(cls)}">${esc(label)}</button></form>`;
}

function killLine(ctx: PageCtx, v: EnforceView): string {
  const k = v.killed;
  if (!k.on) {
    const on = v.tiers.filter((t) => v.on.has(t.tier)).map((t) => TIER_NAME[t.tier].toLowerCase());
    const blocked = Boolean(v.rulesError || v.problems?.length);
    const text = !on.length
      ? ', but no tier is switched on yet, so every PR needs a person.'
      : blocked
        ? ` for ${esc(on.join(' and '))} PRs, but nothing merges until the branch rules below are fixed.`
        : `: ${esc(on.join(' and '))} PRs merge without a person when their checks pass.`;
    return `<div class="enf-kill"><p>Auto-merging is on${text}</p>
      ${act(ctx, '/kill', { project: v.p.id, on: '1' }, 'Stop auto-merging', 'danger')}</div>`;
  }
  const who = `${k.by ? ` by ${esc(k.by)}` : ''}${k.at ? ` ${when(k.at)}` : ''}`;
  if (k.scope === 'env') return `<div class="problems" role="status"><p>Auto-merging is stopped by <code>FACTORY_KILL_SWITCH</code> on the server. Every PR needs a person until it is unset.</p></div>`;
  const scope = k.scope === 'global' ? '*' : v.p.id;
  return `<div class="problems" role="status"><p>Auto-merging is stopped for ${k.scope === 'global' ? 'every project' : esc(v.p.id)}${who}. Every PR needs a person.</p>
    ${act(ctx, '/kill', { project: scope, on: '0' }, 'Resume auto-merging', 'quiet')}</div>`;
}

function tierRow(ctx: PageCtx, v: EnforceView, t: TierStats): string {
  const tier = t.tier as 'low' | 'medium';
  const name = TIER_NAME[tier];
  const path = `/projects/${v.p.id}/enforce`;
  let state: string;
  let control = '';
  if (v.policyAuto && v.policyAuto[tier] !== 'auto') {
    state = `The repo policy keeps ${name.toLowerCase()} with a person (<code>auto_merge.${tier}: human</code>).`;
  } else if (v.on.has(tier)) {
    state = v.killed.on ? `Switched on, but paused while auto-merging is stopped.` : `<b class="ok">${name} merges without a person.</b>`;
    control = act(ctx, path, { tier, on: '0' }, 'Needs a person', 'quiet');
  } else if (t.graduates) {
    state = `Graduated: ${t.settled} settled PRs, ${esc(plural(t.reverts, 'revert'))}. Still needs a person until you switch it on.`;
    control = act(ctx, path, { tier, on: '1' }, 'Let it auto-merge');
  } else {
    state = `Needs a person. Not graduated: ${esc(t.why)}.`;
    control = `<details class="force"><summary>Switch on before it graduates</summary>
      <p class="dim">The ledger records that you switched it on early. The first revert sends it back to needing a person.</p>
      ${act(ctx, path, { tier, on: '1', force: '1' }, 'Switch on anyway', 'quiet')}</details>`;
  }
  return `<li class="tier-row" data-tier="${tier}"><span class="t-name">${name}</span><span class="t-state">${state}</span>${control ? `<span class="t-ctl">${control}</span>` : ''}</li>`;
}

const EVENT_TEXT: Record<string, (p: any) => string> = {
  'enforce.merged': (p) => `merged #${p.pr} at ${String(p.sha).slice(0, 8)}${p.auto ? ' without a person' : ''}`,
  'enforce.merge_refused': (p) => `GitHub refused to merge #${p.pr}: ${p.message ?? ''}`,
  'enforce.enqueued': (p) => `queued #${p.pr} in the merge queue`,
  'enforce.auto_merge_enabled': (p) => `turned on GitHub auto-merge for #${p.pr}`,
  'enforce.disarmed': (p) => `took #${p.pr} out of auto-merge: ${p.why ?? ''}`,
  'enforce.branch_updated': (p) => `updated the branch of #${p.pr}`,
  'enforce.tier_on': (p) => `${p.by} switched the ${p.tier} tier on${p.forced ? ' before it graduated' : ''}`,
  'enforce.tier_off': (p) => `${p.by} sent the ${p.tier} tier back to a person`,
  'enforce.kill_on': (p) => `${p.by} stopped auto-merging`,
  'enforce.kill_off': (p) => `${p.by} resumed auto-merging`,
  'enforce.drop_back': (p) => `the ${p.tier} tier dropped back: ${p.why}`,
  'enforce.group_checked': (p) => `merge group of ${(p.prs ?? []).map((n: number) => `#${n}`).join(', ')}: ${p.state}`,
};

export function enforcePanel(ctx: PageCtx, v: EnforceView): string {
  const s = v.settings;
  const enforcing = v.p.mode === 'enforce';
  const facts = [
    STYLE[s.style],
    s.identity === 'app' ? 'signs in as a GitHub App' : `signs in with the token in <code>${esc(s.tokenEnv)}</code>`,
    `${esc(s.mergeMethod)} merges`,
    s.ciChecks.length ? `CI that must pass: ${s.ciChecks.map((c) => `<code>${esc(c)}</code>`).join(', ')}` : '<span class="bad">no CI listed</span>',
  ];
  const rules = v.rulesError
    ? `<div class="problems" role="alert"><p>Could not read the branch rules: <code>${esc(shortError(v.rulesError))}</code>. Nothing merges until they can be read.</p></div>`
    : v.problems?.length
      ? `<div class="problems" role="alert"><p>The branch rules do not match the ${esc(s.style)} style, so nothing merges:</p><ul>${v.problems.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`
      : '';
  const drops = v.dropBacks.length
    ? `<h3>Dropped back</h3><ul class="drops">${v.dropBacks.map((d) => `<li>${when(d.at)}: the ${esc(d.tier)} tier, because ${esc(d.why)}.</li>`).join('')}</ul>`
    : '';
  const recent = v.recent.length
    ? `<details class="enf-recent"><summary>Recent enforcement (${v.recent.length})</summary><ul>${v.recent
        .map((e) => `<li><span class="dim">${when(e.ts)}</span> ${esc((EVENT_TEXT[e.type] ?? (() => e.type))(e.payload ?? {}))}</li>`)
        .join('')}</ul></details>`
    : '';
  return `<section aria-labelledby="enf-h" class="enf"><h2 id="enf-h">Enforcement</h2>
    <p class="dim">${facts.join(' · ')}.</p>
    ${enforcing ? killLine(ctx, v) : `<p class="dim">This project is in ${esc(v.p.mode)} mode, so the factory merges nothing. Tier switches take effect once it is in enforce mode.</p>`}
    ${rules}
    <ul class="tiers">${v.tiers.filter((t) => t.tier !== 'high').map((t) => tierRow(ctx, v, t)).join('')}
      <li class="tier-row" data-tier="high"><span class="t-name">High risk</span><span class="t-state">High risk always needs a person.</span></li></ul>
    ${drops}${recent}</section>`;
}

/** Overview: what stops or blocks auto-merging anywhere, plus the stop-everything control. */
export function enforceBanner(ctx: PageCtx, views: EnforceView[]): string {
  if (!views.length) return '';
  const items: string[] = [];
  const global = views.find((v) => v.killed.on && v.killed.scope !== 'project');
  if (global?.killed.scope === 'env') items.push('Auto-merging is stopped for every project by <code>FACTORY_KILL_SWITCH</code> on the server.');
  else if (global) items.push(`Auto-merging is stopped for every project${global.killed.by ? ` by ${esc(global.killed.by)}` : ''}. Every PR needs a person. ${act(ctx, '/kill', { project: '*', on: '0' }, 'Resume', 'quiet')}`);
  for (const v of views) {
    const link = `<a href="/projects/${esc(v.p.id)}">${esc(v.p.id)}</a>`;
    if (v.killed.on && v.killed.scope === 'project') items.push(`Auto-merging is stopped for ${link}.`);
    for (const d of v.dropBacks) if (!v.on.has(d.tier)) items.push(`The ${esc(d.tier)} tier of ${link} needs a person again: ${esc(d.why)}.`);
    if (v.rulesError) items.push(`Could not read the branch rules for ${link} (<code>${esc(shortError(v.rulesError))}</code>), so nothing merges there.`);
    else if (v.problems?.length) items.push(`Branch rules for ${link} do not match the ${esc(v.settings.style)} style, so it cannot merge: ${esc(v.problems[0])}`);
  }
  const stop = global ? '' : `<div class="enf-stop">${act(ctx, '/kill', { project: '*', on: '1' }, 'Stop all auto-merging', 'danger')} <span class="dim">Every PR in every project then needs a person.</span></div>`;
  return `${items.length ? `<div class="enf-banner problems" role="alert"><ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : ''}${stop}`;
}

export const ENFORCE_CSS = `
button.danger{background:transparent;border-color:var(--bad);color:var(--bad)}button.danger:hover{background:var(--bad-bg)}
.enf-kill{display:flex;gap:8px 16px;align-items:center;flex-wrap:wrap;margin:8px 0}.enf-kill p{margin:0}
.enf .problems p{margin:0 0 6px}.enf .problems p:last-child{margin:0}
.tiers{list-style:none;margin:12px 0 0;padding:0;background:var(--surface);border:1px solid var(--line);border-radius:8px}
.tier-row{display:grid;grid-template-columns:130px 1fr auto;gap:6px 16px;align-items:center;padding:12px 16px}.tier-row+.tier-row{border-top:1px solid var(--line)}
.t-name{font-weight:650}.t-ctl{justify-self:end}
.force summary{cursor:pointer;color:var(--link);padding:6px 0;font-size:14px}.force p{max-width:340px;font-size:13px;margin:4px 0 8px}
.drops{margin:0;padding-left:18px}
.enf-recent{margin-top:12px}.enf-recent summary{cursor:pointer;color:var(--link);padding:6px 0}.enf-recent ul{margin:4px 0 0;padding-left:18px}
.enf-stop{margin:12px 0 0;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
@media (max-width:640px){.tier-row{grid-template-columns:1fr}.t-ctl{justify-self:start}}
`;
