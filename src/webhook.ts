// GitHub webhook intake. Verifies the HMAC signature, then turns events into
// queued jobs. The webhook never runs the gate inline: it only enqueues, so a
// slow GitHub API or LLM call can't time out the delivery.

import crypto from 'node:crypto';
import { enforceSettings, type ProjectConfig } from './config.ts';
import { GATE_CHECK } from './names.ts';
import type { Ledger } from './ledger.ts';
import { RevertStore } from './revert/store.ts';

export function verifySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex'));
  const got = Buffer.from(header);
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

const GATE_ACTIONS = new Set(['opened', 'synchronize', 'reopened', 'ready_for_review', 'converted_to_draft', 'edited']);

export interface WebhookResult {
  status: number;
  message: string;
  queued: number;
}

export async function handleWebhook(opts: {
  event: string;
  payload: any;
  projects: ProjectConfig[];
  ledger: Ledger;
  /** For recognising the factory's own GitHub App in check events. */
  env?: Record<string, string | undefined>;
}): Promise<WebhookResult> {
  const { event, payload, ledger } = opts;
  if (event === 'ping') return { status: 200, message: 'pong', queued: 0 };

  const repo = String(payload?.repository?.full_name ?? '').toLowerCase();
  const projects = opts.projects.filter((p) => p.repo.toLowerCase() === repo);
  if (!projects.length) return { status: 202, message: `no project configured for ${repo || 'unknown repo'}`, queued: 0 };

  let queued = 0;
  const env = opts.env ?? process.env;
  // The factory's own check (and the suite around it) must not trigger another judgement.
  const ownApp = (p: ProjectConfig, appId: unknown) => {
    const mine = env[enforceSettings(p).appIdEnv];
    return Boolean(mine) && String(appId) === mine;
  };
  // Post-merge watch: a check result on a watched merge commit, or on any commit of the default branch
  // (a later commit can confirm the failure or show it was fixed), moves the open watches along.
  const watches = async (p: ProjectConfig, sha: string, branches: string[], why: string) => {
    const open = await new RevertStore(ledger.db).open(p.id);
    const onDefault = branches.includes(String(payload.repository?.default_branch ?? ''));
    for (const w of open) if (onDefault || w.mergeSha === sha) await q(p, w.pr, 'revert', why);
  };
  const q = async (p: ProjectConfig, pr: number, kind: 'gate' | 'outcome' | 'enforce' | 'revert', reason: string) => {
    if (Number.isInteger(pr) && pr > 0 && (await ledger.enqueue(p.id, pr, kind, reason)) !== null) queued++;
  };

  for (const p of projects) {
    switch (event) {
      case 'pull_request': {
        const pr = Number(payload.pull_request?.number);
        if (payload.action === 'closed') await q(p, pr, 'outcome', 'webhook: closed');
        else if (GATE_ACTIONS.has(payload.action)) await q(p, pr, 'gate', `webhook: ${payload.action}`);
        break;
      }
      case 'pull_request_review':
        // Reviews are the ground truth for calibration (approvals / change requests).
        await q(p, Number(payload.pull_request?.number), 'outcome', `webhook: review ${payload.action}`);
        // An approval, a dismissal or a change request changes the required check: re-judge.
        await q(p, Number(payload.pull_request?.number), 'gate', `webhook: review ${payload.action}`);
        break;
      case 'check_suite':
      case 'check_run': {
        if (payload.action !== 'completed') break;
        if (event === 'check_run' && payload.check_run?.name === GATE_CHECK) break;
        if (ownApp(p, payload[event]?.app?.id)) break;
        const prs = payload[event]?.pull_requests ?? [];
        for (const pr of prs) await q(p, Number(pr.number), 'gate', `webhook: ${event} completed`);
        const item = payload[event] ?? {};
        const branch = event === 'check_run' ? item.check_suite?.head_branch : item.head_branch;
        await watches(p, String(item.head_sha ?? ''), branch ? [String(branch)] : [], `webhook: ${event}`);
        break;
      }
      case 'status': {
        // Legacy commit statuses carry only a SHA: find PRs we judged at that SHA.
        if (payload.state === 'pending') break;
        // The factory's own check does not re-judge, except with a token: then anyone with write access can
        // post this status, so the factory looks again and replaces a check it did not post.
        if (payload.context === GATE_CHECK && enforceSettings(p).identity !== 'token') break;
        const sha = String(payload.sha ?? '');
        for (const d of await ledger.latestDecisions(p.id)) if (d.headSha === sha) await q(p, d.prNumber, 'gate', 'webhook: status');
        await watches(p, sha, (payload.branches ?? []).map((b: any) => String(b?.name ?? '')), 'webhook: status');
        break;
      }
      case 'merge_group': {
        // A merge queue made a group commit: the factory must post its check there too.
        if (payload.action !== 'checks_requested') break;
        const m = /pr-(\d+)-/.exec(String(payload.merge_group?.head_ref ?? ''));
        if (m) await q(p, Number(m[1]), 'enforce', `group:${payload.merge_group.head_sha}`);
        break;
      }
      case 'push': {
        // A policy change on the default branch re-judges every open PR we know about.
        const defaultRef = `refs/heads/${payload.repository?.default_branch}`;
        const touched = (payload.commits ?? []).some((c: any) =>
          [...(c.added ?? []), ...(c.modified ?? []), ...(c.removed ?? [])].includes(p.policyPath),
        );
        if (payload.ref === defaultRef && touched) {
          const outcomes = await ledger.outcomes(p.id);
          for (const d of await ledger.latestDecisions(p.id)) {
            const o = outcomes.get(`${p.id}#${d.prNumber}`);
            if (!o || o.state === 'open') await q(p, d.prNumber, 'gate', 'webhook: policy changed');
          }
        }
        break;
      }
      default:
        return { status: 202, message: `ignored event ${event}`, queued: 0 };
    }
  }
  return { status: 202, message: 'queued', queued };
}
