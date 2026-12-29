// Enforce mode, per PR: gather CI, reviews and branch rules, post the required check,
// then (only in enforce mode, with matching rules and no kill switch) merge, queue,
// update the branch, or arm GitHub auto-merge. Every action is a ledger event.

import { enforceSettings, type ProjectConfig } from '../config.ts';
import { GATE_CHECK } from '../names.ts';
import type { GateDecision } from '../gate.ts';
import type { EnforceClient } from '../hosts/github-enforce.ts';
import type { Ledger } from '../ledger.ts';
import type { Policy } from '../policy.ts';
import { approvalState, ciState, computeCheck, requiredGroups, type CheckResult, type CiState } from './check.ts';
import { parseCodeowners, type OwnerRule } from './codeowners.ts';
import { protectionProblems, type BranchRules } from './protection.ts';
import type { AutoTier, EnforceState } from './state.ts';

export const RULES_CACHE_MS = 10 * 60_000;
export const CHECK_REFRESH_MS = 7 * 24 * 3600_000;
/** A disarm GitHub keeps refusing is given up after this many tries (the PR was usually merged or closed). */
const DISARM_TRIES = 5;

/** How long to wait before each new try after GitHub refuses a merge; then it stays with the person. */
export const MERGE_RETRY_MS = [5_000, 20_000, 60_000];

/** CI checks the branch rules pin to one app: only runs from that app count. */
const pinsOf = (rules: BranchRules): Record<string, number> =>
  Object.fromEntries(rules.requiredChecks.filter((c) => c.appId != null && c.context !== GATE_CHECK).map((c) => [c.context, c.appId as number]));

/** The GitHub login of the policy person whose Linear email is `email`, if any. */
const loginOf = (policy: Policy, email: string): string | undefined =>
  Object.values(policy.people).find((v) => v.linear?.toLowerCase() === email.toLowerCase())?.github;

const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'];

export interface EnforceContext {
  policy: Policy;
  defaultBranch: string;
}

interface Armed {
  kind: 'queue' | 'auto';
  sha: string;
  nodeId: string;
  /** Failed disarm attempts so far. */
  tries?: number;
}

/** Whether a PR is a revert the factory may merge on its own (see RevertWatcher.verifiedRevert). */
export type VerifiedRevert = (p: ProjectConfig, pr: number, headSha: string, defaultBranch: string) => Promise<boolean>;

/** Whether a person accepted a task's pull request with blocking findings open (tasks/pipeline.ts accept). */
export type AcceptedOpen = (p: ProjectConfig, pr: number) => Promise<boolean>;

export class Enforcer {
  private o: { ledger: Ledger; state: EnforceState; clientFor: (p: ProjectConfig) => EnforceClient; log: (m: string) => void; now: () => number; dashboardUrl?: string; verifiedRevert?: VerifiedRevert; heldRevert?: VerifiedRevert; acceptedOpen?: AcceptedOpen };
  private cache = new Map<string, { at: number; rules: BranchRules; problems: string[]; owners: OwnerRule[] | null }>();

  constructor(o: { ledger: Ledger; state: EnforceState; clientFor: (p: ProjectConfig) => EnforceClient; log: (m: string) => void; now?: () => number; dashboardUrl?: string; verifiedRevert?: VerifiedRevert; heldRevert?: VerifiedRevert; acceptedOpen?: AcceptedOpen }) {
    this.o = { ...o, now: o.now ?? Date.now };
  }

  /** Branch rules and what does not match the style; cached 10 minutes per project. */
  async rules(p: ProjectConfig, defaultBranch: string): Promise<{ rules: BranchRules; problems: string[]; owners: OwnerRule[] | null }> {
    const hit = this.cache.get(p.id);
    if (hit && this.o.now() - hit.at < RULES_CACHE_MS) return hit;
    const client = this.o.clientFor(p);
    const s = enforceSettings(p);
    const rules = await client.branchRules(defaultBranch);
    const problems = protectionProblems(s.style, s.identity, await client.appId(), rules, { allowUnprotected: Boolean(p.allowUnprotectedBranch) });
    let owners: OwnerRule[] | null = null;
    for (const path of CODEOWNERS_PATHS) {
      const text = await client.readFile(defaultBranch, path);
      if (text !== null) {
        owners = parseCodeowners(text);
        break;
      }
    }
    const entry = { at: this.o.now(), rules, problems, owners };
    this.cache.set(p.id, entry);
    return entry;
  }

  forget(projectId: string): void {
    this.cache.delete(projectId);
  }

  private armedKey(p: ProjectConfig, pr: number) {
    return `enforce:armed:${p.id}:${pr}`;
  }

  private async event(p: ProjectConfig, type: string, payload: Record<string, unknown>): Promise<void> {
    await this.o.ledger.recordEvent(p.id, `enforce.${type}`, payload);
  }

  /** Judges the check for one decision, posts it, and acts on it when allowed. */
  async act(p: ProjectConfig, d: GateDecision, ctx: EnforceContext): Promise<CheckResult> {
    const client = this.o.clientFor(p);
    const s = enforceSettings(p);
    const { rules, problems, owners } = await this.rules(p, ctx.defaultBranch);
    const ci = ciState(s.ciChecks, await client.checkRuns(d.headSha), await client.statuses(d.headSha), pinsOf(rules));

    const reviews = await client.reviews(d.prNumber);
    const writers = new Set<string>();
    for (const who of new Set(reviews.map((r) => r.user))) if (await client.canWrite(who)) writers.add(who);
    const paths = d.facts.files.flatMap((f) => (f.previousPath && f.previousPath !== f.path ? [f.path, f.previousPath] : [f.path]));
    const required: string[][] = [];
    for (const group of requiredGroups(ctx.policy, owners, paths)) {
      const expanded: string[] = [];
      for (const who of group) {
        if (!who.includes('/')) expanded.push(who);
        else {
          const [org, team] = who.split('/');
          try {
            expanded.push(...(await client.teamMembers(org, team)));
          } catch (e) {
            this.o.log(`[${p.id} #${d.prNumber}] ${(e as Error).message}; nobody can satisfy ${who} until it is readable`);
            expanded.push(who);
          }
        }
      }
      required.push(expanded);
    }
    const updated = await this.o.state.cursor(`enforce:updated:${p.id}:${d.prNumber}`);
    let factoryUpdate: { from: string } | undefined;
    if (updated && updated !== d.headSha) {
      if (await client.baseOnlyUpdate(updated, d.headSha, ctx.defaultBranch)) factoryUpdate = { from: updated };
    }
    // A dashboard approval counts only for the exact head the person approved.
    const approved = await this.o.state.approval(p.id, d.prNumber);
    const dashboard = approved && approved.sha === d.headSha ? { by: approved.by, login: loginOf(ctx.policy, approved.by) } : undefined;
    const approval = approvalState({ reviews, headSha: d.headSha, author: d.facts.author, factoryLogin: await client.login(), writers, required, factoryUpdate, dashboard });

    const kill = await this.o.state.killed(p.id);
    const tiers = await this.o.state.tiersOn(p.id);
    // A pull request a person accepted with blocking findings open is theirs to merge, whatever its tier.
    const accepted = Boolean(await this.o.acceptedOpen?.(p, d.prNumber));
    const tierOn = !accepted && d.finalTier !== 'high' && tiers.has(d.finalTier) && ctx.policy.autoMerge[d.finalTier] === 'auto';
    const acting = p.mode === 'enforce';
    const verifiedRevert = acting && this.o.verifiedRevert ? await this.o.verifiedRevert(p, d.prNumber, d.headSha, ctx.defaultBranch) : false;
    const heldRevert = !verifiedRevert && this.o.heldRevert ? await this.o.heldRevert(p, d.prNumber, d.headSha, ctx.defaultBranch) : false;
    const result = computeCheck({
      verifiedRevert,
      heldRevert,
      decision: d,
      ci,
      approval,
      tierOn,
      killed: kill.on || !acting,
      intoDefault: d.facts.baseRef === ctx.defaultBranch,
      rulesOk: problems.length === 0,
    });
    // A verified revert is not tier-based: its key says so, and it is never marked as auto-merged (never watched for reverting).
    const autoKind = verifiedRevert && result.auto ? 'revert' : d.finalTier;
    await this.post(p, client, d.prNumber, d.headSha, result, autoKind);
    const countsAuto = result.auto && autoKind !== 'revert';

    const armedRaw = await this.o.state.cursor(this.armedKey(p, d.prNumber));
    const armed: Armed | null = armedRaw ? JSON.parse(armedRaw) : null;
    const mayAct = acting && !problems.length && !kill.on && result.state === 'success';
    const keepArmed = mayAct && (s.style === 'gate' || result.auto);
    if (armed && !keepArmed) await this.disarm(p, client, d.prNumber, armed, 'the check no longer passes on its own');
    if (!mayAct) {
      await this.o.state.setRefusal(p.id, d.prNumber, null); // whatever GitHub said, the check is what holds it now
      return result;
    }

    const m = await client.mergeable(d.prNumber);
    if (m.closed) {
      await this.o.state.setRefusal(p.id, d.prNumber, null);
      return result;
    }
    if (m.headSha !== d.headSha) return result; // a newer commit is coming; it gets judged on its own
    const base = { pr: d.prNumber, sha: d.headSha, policy_hash: d.policyHash, auto: result.auto, ...(dashboard && !result.auto ? { approved_by: dashboard.by } : {}) };
    if (s.style === 'reviews') {
      if (result.auto && armed?.sha !== d.headSha) {
        await client.enableAutoMerge(m.nodeId, s.mergeMethod, d.headSha);
        await this.o.state.setCursor(this.armedKey(p, d.prNumber), JSON.stringify({ kind: 'auto', sha: d.headSha, nodeId: m.nodeId }));
        // Not marked as merged without a person: in reviews style GitHub waits for a person's approval.
        await this.event(p, 'auto_merge_enabled', base);
      }
      return result;
    }
    if (rules.mergeQueue) {
      if (armed?.sha !== d.headSha) {
        await client.enqueue(m.nodeId, d.headSha);
        await this.o.state.setCursor(this.armedKey(p, d.prNumber), JSON.stringify({ kind: 'queue', sha: d.headSha, nodeId: m.nodeId }));
        if (countsAuto) await this.o.state.markAuto(p.id, d.prNumber, 'enqueued');
        await this.event(p, 'enqueued', base);
      }
      return result;
    }
    if (m.behind) {
      if (m.fromFork) return result;
      if (await client.updateBranch(d.prNumber, d.headSha)) {
        await this.o.state.setCursor(`enforce:updated:${p.id}:${d.prNumber}`, d.headSha);
        await this.event(p, 'branch_updated', base);
      }
      return result;
    }
    if (m.mergeable === false) {
      await this.refused(p, d, 'it has conflicts with the base branch', base);
      return result;
    }
    const merged = await client.merge(d.prNumber, d.headSha, s.mergeMethod);
    if (merged.merged) {
      if (countsAuto) await this.o.state.markAuto(p.id, d.prNumber, 'merged');
      await this.event(p, 'merged', { ...base, method: s.mergeMethod });
      await this.o.state.setRefusal(p.id, d.prNumber, null);
      // Record it now: without webhooks the next poll could be a minute away.
      await this.o.ledger.enqueue(p.id, d.prNumber, 'outcome', 'merged by Masna');
      this.o.log(`[${p.id} #${d.prNumber}] merged at ${d.headSha.slice(0, 8)} (${result.title})`);
    } else {
      await this.refused(p, d, merged.message, base);
    }
    return result;
  }

  /** Keeps why the merge did not happen and, a few times, queues the PR to be judged and merged again. */
  private async refused(p: ProjectConfig, d: GateDecision, message: string, base: Record<string, unknown>): Promise<void> {
    const last = await this.o.state.refusal(p.id, d.prNumber);
    const tries = (last?.sha === d.headSha ? last.tries : 0) + 1;
    const wait = MERGE_RETRY_MS[tries - 1];
    await this.o.state.setRefusal(p.id, d.prNumber, { sha: d.headSha, message, tries, retrying: wait !== undefined });
    if (wait !== undefined) await this.o.ledger.enqueue(p.id, d.prNumber, 'gate', 'retry: merge refused', wait, { sooner: true });
    // Recorded after the reason is stored: the event is what makes an open PR page read it.
    await this.event(p, 'merge_refused', { ...base, message });
  }

  /** CI for one commit, as the check judges it (listed checks, app pins). */
  async ciNow(p: ProjectConfig, sha: string, defaultBranch: string): Promise<CiState> {
    const client = this.o.clientFor(p);
    const { rules } = await this.rules(p, defaultBranch);
    return ciState(enforceSettings(p).ciChecks, await client.checkRuns(sha), await client.statuses(sha), pinsOf(rules));
  }

  private async post(p: ProjectConfig, client: EnforceClient, pr: number, sha: string, result: CheckResult, tier: string): Promise<void> {
    // The tier rides along with "auto" so a merge-group check can confirm the tier is still on.
    const key = `${result.state}|${result.auto ? `auto:${tier}` : ''}|${result.title}`;
    const last = await this.o.ledger.getReport(p.id, pr, 'enforce');
    const fresh = last && last.headSha === sha && last.verdict === key && this.o.now() - Date.parse(last.postedAt) < CHECK_REFRESH_MS;
    if (fresh && enforceSettings(p).identity !== 'token') return;
    if (fresh) {
      // With a token the check is a commit status anyone with write access can post: make sure ours is the latest.
      const latest = (await client.statuses(sha)).find((x) => x.context === GATE_CHECK);
      if (!latest || latest.state === result.state) return;
      this.o.log(`[${p.id} #${pr}] ${GATE_CHECK} was overwritten (${latest.state}); posting ours again`);
    }
    const page = this.o.dashboardUrl ? `${this.o.dashboardUrl}/p/${p.id}/prs/${pr}` : undefined;
    // A PR waiting for a person gets a link straight to where it is approved.
    const shown = page && result.state === 'pending' && result.title.startsWith('waiting for your approval') ? { ...result, summary: `Approve and merge it here: ${page}\n\n${result.summary}` } : result;
    const id = await client.postCheck(sha, shown, page);
    await this.o.ledger.saveReport({ project: p.id, prNumber: pr, channel: 'enforce', headSha: sha, externalId: id, verdict: key });
  }

  /** Takes a PR out of the queue or GitHub auto-merge. A refusal is kept and retried, up to DISARM_TRIES times. */
  private async disarm(p: ProjectConfig, client: EnforceClient, pr: number, armed: Armed, why: string): Promise<boolean> {
    try {
      if (armed.kind === 'auto') await client.disableAutoMerge(armed.nodeId);
      else await client.dequeue(armed.nodeId);
    } catch (e) {
      const tries = (armed.tries ?? 0) + 1;
      const message = (e as Error).message;
      this.o.log(`[${p.id} #${pr}] could not disarm (${armed.kind}, try ${tries}): ${message}`);
      if (tries < DISARM_TRIES) {
        await this.o.state.setCursor(this.armedKey(p, pr), JSON.stringify({ ...armed, tries }));
        await this.event(p, 'disarm_failed', { pr, sha: armed.sha, kind: armed.kind, why, message, tries });
      } else {
        await this.o.state.setCursor(this.armedKey(p, pr), null);
        await this.event(p, 'disarm_gave_up', { pr, sha: armed.sha, kind: armed.kind, why, message, tries });
      }
      return false;
    }
    await this.o.state.setCursor(this.armedKey(p, pr), null);
    await this.o.state.unmarkAuto(p.id, pr); // it will not land without a person now
    await this.event(p, 'disarmed', { pr, sha: armed.sha, kind: armed.kind, why });
    return true;
  }

  /** Kill switch on (or a tier off): disarms everything armed for auto PRs. Returns the PRs touched. */
  async sweep(p: ProjectConfig): Promise<number[]> {
    const client = this.o.clientFor(p);
    const kill = await this.o.state.killed(p.id);
    const rows = await this.o.ledger.db.query<{ key: string; value: string }>('SELECT key, value FROM cursors WHERE key LIKE $1', [`enforce:armed:${p.id}:%`]);
    const auto = await this.o.state.autoMerged(p.id);
    const touched: number[] = [];
    for (const row of rows) {
      const pr = Number(row.key.split(':').at(-1));
      const armed: Armed = JSON.parse(row.value);
      if (kill.on && (armed.kind === 'auto' || auto.has(pr))) {
        await this.disarm(p, client, pr, armed, `kill switch (${kill.scope})`);
        touched.push(pr);
      }
    }
    return touched;
  }

  /** Merge queue: the group commit passes only if each PR still passes at the head it was queued with. */
  async group(p: ProjectConfig, groupSha: string, prs: { pr: number; headSha: string }[], defaultBranch: string): Promise<CheckResult> {
    const client = this.o.clientFor(p);
    const s = enforceSettings(p);
    const kill = await this.o.state.killed(p.id);
    const tiers = await this.o.state.tiersOn(p.id);
    const { problems } = await this.rules(p, defaultBranch);
    const bad: string[] = [];
    for (const e of prs) {
      const r = await this.o.ledger.getReport(p.id, e.pr, 'enforce');
      const [state, auto] = (r?.verdict ?? '').split('|');
      if (!r || r.headSha !== e.headSha || state !== 'success') bad.push(`#${e.pr} no longer passes at ${e.headSha.slice(0, 8)}`);
      else if (auto?.startsWith('auto') && (kill.on || p.mode !== 'enforce')) bad.push(`#${e.pr} passed without a person, and the kill switch is on`);
      else if (auto === 'auto:revert') {
        if (!this.o.verifiedRevert || !(await this.o.verifiedRevert(p, e.pr, e.headSha, defaultBranch))) bad.push(`#${e.pr} is no longer a verified revert`);
      } else if (auto?.startsWith('auto') && !tiers.has(auto.slice('auto:'.length) as AutoTier)) bad.push(`#${e.pr} passed without a person, and its ${auto.slice('auto:'.length)} tier is no longer switched on`);
    }
    const ci = ciState(s.ciChecks, await client.checkRuns(groupSha), await client.statuses(groupSha), pinsOf((await this.rules(p, defaultBranch)).rules));
    const list = prs.map((e) => `#${e.pr}`).join(', ');
    const result: CheckResult = problems.length
      ? { state: 'failure', title: 'merge group: the branch rules no longer match', summary: problems.join('\n'), auto: false }
      : bad.length
      ? { state: 'failure', title: `merge group: ${bad[0]}`, summary: bad.join('\n'), auto: false }
      : ci.state === 'failure'
        ? { state: 'failure', title: `merge group CI failing: ${ci.failed.join(', ')}`, summary: `Group of ${list}.`, auto: false }
        : ci.state === 'pending' && !(ci.unlisted && !ci.missing.length)
          ? { state: 'pending', title: 'merge group: waiting for CI', summary: `Group of ${list}.`, auto: false }
          : { state: 'success', title: `merge group of ${list} passes`, summary: 'Every PR passes at the head it was queued with, and the group CI is green.', auto: false };
    await client.postCheck(groupSha, result);
    await this.event(p, 'group_checked', { sha: groupSha, prs: prs.map((e) => e.pr), state: result.state });
    return result;
  }
}
