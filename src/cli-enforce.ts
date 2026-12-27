// CLI helpers for phase 3 (enforce): project flags, `masna enforce`, `masna kill`, doctor checks.

import { enforceEnvMissing, enforceSettings, GATE_CHECK, type EnforceSettings, type GateMode, type ProjectConfig } from './config.ts';
import { protectionProblems, type BranchRules } from './enforce/protection.ts';
import type { AutoTier, DropBack, EnforceState, KillState } from './enforce/state.ts';
import type { GitHost } from './hosts/host.ts';
import type { ProjectReport } from './outcomes.ts';
import type { Policy } from './policy.ts';

export interface EnforceFlags {
  mode?: string;
  'enforce-style'?: string;
  identity?: string;
  'app-id-env'?: string;
  'app-key-env'?: string;
  'enforce-token-env'?: string;
  'merge-method'?: string;
  'ci-check'?: string[];
}

/** Applies `project set` enforce flags. Refuses mode enforce while the identity's env vars are unset. */
export function applyEnforceFlags(p: ProjectConfig, f: EnforceFlags, env: Record<string, string | undefined>): ProjectConfig {
  const out: ProjectConfig = { ...p };
  const e: Partial<EnforceSettings> = { ...(p.enforce ?? {}) };
  if (f['enforce-style']) e.style = f['enforce-style'] as EnforceSettings['style'];
  if (f.identity) e.identity = f.identity as EnforceSettings['identity'];
  if (f['app-id-env']) e.appIdEnv = f['app-id-env'];
  if (f['app-key-env']) e.appKeyEnv = f['app-key-env'];
  if (f['enforce-token-env']) e.tokenEnv = f['enforce-token-env'];
  if (f['merge-method']) e.mergeMethod = f['merge-method'] as EnforceSettings['mergeMethod'];
  if (f['ci-check']?.includes(GATE_CHECK)) throw new Error(`--ci-check cannot list ${GATE_CHECK}: it is Masna's own check, and it would wait for itself`);
  if (f['ci-check']?.length) e.ciChecks = [...f['ci-check']];
  if (Object.keys(e).length) out.enforce = e;
  if (f.mode) out.mode = f.mode as GateMode;
  if (out.mode === 'enforce' && (f.mode === 'enforce' || p.mode === 'enforce')) {
    const missing = enforceEnvMissing(out, env);
    if (missing.length) throw new Error(`enforce mode needs these env vars set first: ${missing.join(', ')} (see https://mahmoud0alabsi.github.io/masna/docs/guides/github-app-by-hand/)`);
    if (!enforceSettings(out).ciChecks.length) throw new Error(`enforce mode needs the CI that must pass: add --ci-check NAME (one per check)`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// masna enforce <project> [--auto TIER | --human TIER] [--force]

export const ENFORCE_USAGE = 'usage: masna enforce <project> [--auto low|medium | --human low|medium] [--force]';
export const KILL_USAGE = 'usage: masna kill on|off [<project>]   (no project = every project)';

export type EnforceCommand = { show: string } | { project: string; tier: AutoTier; on: boolean; force: boolean };

export function parseEnforceCommand(positionals: string[], f: { auto?: string; human?: string; force?: boolean }): EnforceCommand {
  const project = positionals[0];
  if (!project) throw new Error(ENFORCE_USAGE);
  if (f.auto && f.human) throw new Error(`use either --auto or --human\n${ENFORCE_USAGE}`);
  const tier = f.auto ?? f.human;
  if (!tier) return { show: project };
  if (tier !== 'low' && tier !== 'medium') throw new Error(`the tier must be low or medium (high never auto-merges)\n${ENFORCE_USAGE}`);
  return { project, tier, on: Boolean(f.auto), force: Boolean(f.force) };
}

export function parseKillCommand(sub: string | undefined, rest: string[]): { on: boolean; project: string | '*' } {
  if (sub !== 'on' && sub !== 'off') throw new Error(KILL_USAGE);
  return { on: sub === 'on', project: rest[0] ?? '*' };
}

/** Switches a tier; refusals throw with the reason. Returns what changed, for printing. */
export async function runEnforce(
  cmd: { project: string; tier: AutoTier; on: boolean; force: boolean },
  d: { state: EnforceState; report: ProjectReport; policy: Policy; actor: string },
): Promise<string> {
  const stats = d.report.tiers.find((t) => t.tier === cmd.tier);
  const r = await d.state.setTier(cmd.project, cmd.tier, cmd.on, d.actor, { force: cmd.force, policy: d.policy, graduates: stats?.graduates ?? false });
  if (!r.ok) throw new Error(`${r.reason}${stats && !stats.graduates ? ` (${stats.why})` : ''}`);
  return cmd.on
    ? `the ${cmd.tier} tier of ${cmd.project} now auto-merges${cmd.force && !stats?.graduates ? ' (forced before graduating; recorded)' : ''}.`
    : `the ${cmd.tier} tier of ${cmd.project} needs a person again.`;
}

/** Text for `masna enforce <project>`. */
export function enforceSummary(p: ProjectConfig, report: ProjectReport, on: Set<string>, kill: KillState, drops: DropBack[]): string[] {
  const s = enforceSettings(p);
  const lines = [`${p.id}: mode ${p.mode}, style ${s.style}, identity ${s.identity}, CI ${s.ciChecks.join(', ') || '(none listed)'}`];
  if (kill.on) lines.push(`  KILL SWITCH ON (${kill.scope}${kill.by ? `, by ${kill.by}` : ''}): every PR needs a person`);
  for (const t of report.tiers) {
    lines.push(`  ${t.tier.padEnd(6)} ${on.has(t.tier) ? 'AUTO  ' : 'person'}  ${t.graduates ? 'graduated' : `not graduated: ${t.why}`}`);
  }
  lines.push('  high   person  (always)');
  for (const d of drops) lines.push(`  dropped back: ${d.tier} on ${d.at.slice(0, 10)}, ${d.why}`);
  return lines;
}

// ---------------------------------------------------------------------------
// masna doctor, for projects that enforce (or did)

export interface EnforceProbe {
  rules: BranchRules | Error;
  login: string | Error;
  appId: number | null;
  /** Check names seen on recent PR head commits, open or merged. */
  seenChecks: string[];
  /** Check names seen on merge-group commits, or null when there is no merge queue or no group yet. */
  groupChecks: string[] | null;
  /** Whether the App may re-run Actions workflows; null when unknown. */
  actionsWrite?: boolean | null;
}

/** Check names on recent PR heads: open PRs first, then merged ones when a wanted check is still missing. */
export async function recentChecks(host: Pick<GitHost, 'listPullRequests'>, names: (sha: string) => Promise<string[]>, wanted: string[]): Promise<string[]> {
  const seen: string[] = [];
  for (const state of ['open', 'merged'] as const) {
    for (const pr of await host.listPullRequests(state, 5)) if (pr.headSha) seen.push(...(await names(pr.headSha)));
    if (wanted.every((c) => seen.includes(c))) break;
  }
  return seen;
}

export function enforceDoctor(p: ProjectConfig, env: Record<string, string | undefined>, probe: EnforceProbe): { ok: string[]; fix: string[]; warn: string[] } {
  const s = enforceSettings(p);
  const ok: string[] = [];
  const fix: string[] = [];
  const warn: string[] = [];
  const missing = enforceEnvMissing(p, env);
  if (missing.length) {
    fix.push(`set ${missing.join(', ')} (${s.identity === 'app' ? 'the GitHub App id and private key; see https://mahmoud0alabsi.github.io/masna/docs/guides/github-app-by-hand/' : 'the enforce token'})`);
    return { ok, fix, warn };
  }
  if (probe.login instanceof Error) fix.push(`cannot sign in to GitHub: ${probe.login.message}`);
  else ok.push(`signed in as ${probe.login}`);
  if (s.identity === 'token') warn.push('with a token, the required check cannot be pinned to Masna: anyone with write access could post a passing ${GATE_CHECK}. A GitHub App is safer.');
  if (probe.rules instanceof Error) {
    fix.push(`cannot read the branch rules: ${probe.rules.message}`);
    return { ok, fix, warn };
  }
  const rules = probe.rules;
  if (p.mode !== 'enforce') {
    if (rules.requiredChecks.some((c) => c.context === GATE_CHECK)) warn.push(`the branch rules still require ${GATE_CHECK}; Masna keeps posting it (approval-only). Remove the requirement if you are done with enforce.`);
    return { ok, fix, warn };
  }
  const allowed = Boolean(p.allowUnprotectedBranch) && s.style === 'gate';
  const problems = protectionProblems(s.style, s.identity, probe.appId, rules, { allowUnprotected: allowed });
  if (allowed && protectionProblems(s.style, s.identity, probe.appId, rules).length) {
    warn.push(`WARNING: no branch rules require ${GATE_CHECK}, allowed for testing only. Masna merges what passes, but nothing stops a person merging around it. Add the rules, then run masna project set ${p.id} --allow-unprotected-branch off.`);
  } else if (problems.length) fix.push(...problems);
  else ok.push(`branch rules match the ${s.style} style${rules.mergeQueue ? ' (merge queue on)' : ''}`);
  if (!rules.readable.classic) warn.push('cannot read classic branch protection: grant the App "Administration: read", or Masna may miss rules set there');
  if (!s.ciChecks.length) {
    const today = rules.requiredChecks.map((c) => c.context).filter((c) => c !== GATE_CHECK);
    fix.push(`list the CI that must pass: masna project set ${p.id} ${today.length ? today.map((c) => `--ci-check ${c}`).join(' ') : '--ci-check NAME'}`);
  }
  if (s.revert !== 'off' && probe.actionsWrite === false) {
    warn.push('the GitHub App lacks "actions: write": after a merge breaks CI, Masna cannot re-run the failed job to rule out a flaky test and waits for the next commit instead. Grant it in the App settings.');
  }
  for (const c of s.ciChecks) {
    if (!probe.seenChecks.includes(c)) warn.push(`CI check "${c}" was not seen on recent PRs; check the name (PRs wait for it until it reports)`);
    if (rules.mergeQueue && probe.groupChecks && !probe.groupChecks.includes(c)) warn.push(`CI check "${c}" never ran on a merge-group commit: add \`merge_group\` to its workflow triggers, or queued PRs wait forever`);
  }
  return { ok, fix, warn };
}
