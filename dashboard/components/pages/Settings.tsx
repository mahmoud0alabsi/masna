'use client';

// A project's settings. The section list has three groups, as one Settings area: this project,
// its connections, and this computer (what applies to every project, on its own page).

import Link from 'next/link';
import { useState } from 'react';
import type { SettingsView, SetupReport } from '@api/types.ts';
import { connectionSummary } from '../../lib/connections';
import { postAction } from '../../lib/api';
import { ago } from '../../lib/format';
import { BROKE_STATUSES, enforceEventText, plural, WATCH_WORDS } from '../../lib/words';
import { ConfirmDialog } from '../ConfirmDialog';
import { Graduation } from '../Graduation';
import { COMPUTER_SECTIONS, SettingsNav, type NavGroup } from '../SettingsNav';
import { COMPUTER_SETTINGS } from '../../lib/route';
import { CONNECTION_SECTIONS, PROJECT_SECTIONS, ProjectConfig, Row, SettingsSection } from '../ProjectConfig';
import { useSession } from '../LiveProvider';
import { State } from '../State';
import { useApi } from '../useApi';
import { useHashTarget } from '../useHashTarget';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';

const PAD = 'flex flex-col gap-3 px-4 py-3.5 text-[13px]';
const BTN = 'rounded-md border border-line-2 px-3 py-1.5 text-[13px] max-md:py-[11px] font-medium hover:bg-line disabled:opacity-50';
const TIER_NAME = { low: 'Low risk', medium: 'Medium risk' } as const;
const MODE_TEXT: Record<string, string> = {
  observe: 'Observe: the gate decides in shadow and posts nothing.',
  advisory: 'Advisory: the gate posts its verdict on each PR.',
  enforce: 'Enforce: PRs in switched-on tiers merge without a person.',
};
const shortError = (m: string) => m.replace(/:\s*\{[\s\S]*$/, '').slice(0, 160);

type EnforceSettings = { style?: string; identity?: string; tokenEnv?: string; mergeMethod?: string; ciChecks?: string[] };
type Pending = { title: string; body: string; label: string; danger?: boolean; run: () => Promise<void> } | null;

export function Settings() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const enc = project ? encodeURIComponent(project) : '';
  const { session } = useSession();
  const now = useNow(30_000);
  const { data, error, reload } = useApi<SettingsView>(project ? `/api/projects/${enc}/settings` : null, { project: project ?? undefined, jobs: true });
  // The same checks as the setup list, for the Connections row.
  const setup = useApi<SetupReport>(project ? '/api/setup' : null, { setup: true });
  useHashTarget(Boolean(data));
  const [pending, setPending] = useState<Pending>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!route) return <State kind="loading" layout="settings" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading settings…" layout="settings" />;

  const can = session?.can;
  const send = async (path: string, body: object, okText: string) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction(path, body, session.csrf);
    setBusy(false);
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? okText) : `${r.title ? `${r.title}: ` : ''}${r.error ?? 'Masna refused.'}` });
  };
  const tierSwitch = (tier: 'low' | 'medium', on: boolean, force = false) =>
    setPending({
      title: on ? `Let ${TIER_NAME[tier].toLowerCase()} PRs merge without a person?` : `Send ${TIER_NAME[tier].toLowerCase()} PRs back to a person?`,
      body: on
        ? force
          ? 'This tier has not graduated. The ledger records that you switched it on early, and the first revert sends it back to a person.'
          : 'PRs in this tier merge on their own once their checks pass. The first revert sends the tier back to a person.'
        : 'Every PR in this tier needs a person again.',
      label: on ? (force ? 'Switch on anyway' : 'Let it auto-merge') : 'Needs a person',
      danger: on,
      run: () => send(`/api/projects/${enc}/tier`, { tier, on, force }, on ? `${TIER_NAME[tier]} is switched on.` : `${TIER_NAME[tier]} needs a person again.`),
    });

  const e = data.enforce;
  const s = (e?.settings ?? {}) as EnforceSettings;
  const k = e?.killed;
  const h = data.health;
  const warnings: string[] = [];
  const gh = data.github;
  if (h.poll && !h.poll.ok) warnings.push(`Could not read ${data.repo} from GitHub ${ago(h.poll.at, now)}: ${shortError(h.poll.error ?? '')}.${gh.via === 'app' ? '' : ` Check that ${data.tokenEnv} holds a token with read access to this repo.`}`);
  if (gh.via === 'tokens' && !h.readTokenSet) warnings.push(`${data.tokenEnv} is not set, so GitHub is read without a token: public repos only, 60 requests an hour.`);
  if (h.writeTokenSet === false) warnings.push(`Advisory mode is on but ${data.writeTokenEnv ?? 'write_token_env'} is not set, so nothing is posted to PRs.`);
  if (h.failedJobs) warnings.push(`${plural(h.failedJobs, 'job')} gave up after 5 tries. See the ledger’s job queue for the errors, fix the cause, then retry them.`);
  const enforceToken = data.config.enforce.identity === 'token' && gh.via === 'app' && (data.mode === 'enforce' || data.enforce);
  const reverts = data.reverts.filter((w) => BROKE_STATUSES.includes(w.status));

  const githubBlock = (
    <div className={PAD}>
        {gh.via === 'app' ? (
          gh.installed ? (
            <p className="text-[13px]">
              Masna acts here as <span className="code">{gh.bot}</span>: its reads, comments, branches, commits, PRs and merges show as the bot, not as you.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-[13px]">
              <p className="flex-1">
                {gh.installed === false
                  ? `Masna’s App ${gh.bot ?? ''} is not installed on ${data.repo} yet, so Masna cannot read or write it.`
                  : `Could not check Masna’s App on ${data.repo}: ${shortError(gh.error ?? '')}`}
              </p>
              {gh.installUrl && (
                <a href={gh.installUrl} target="_blank" rel="noreferrer" className={BTN}>
                  Install on {data.repo.split('/')[0]}
                </a>
              )}
            </div>
          )
        ) : (
          <>
            <p className="text-[13px]">
              Masna uses the tokens in <span className="code">{data.tokenEnv}</span>
              {data.writeTokenEnv ? <> and <span className="code">{data.writeTokenEnv}</span></> : null}, so what it does shows under that token’s account.
            </p>
            {can?.config ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="flex-1 text-xs text-dim">Give Masna its own bot on GitHub, once, for every project.</p>
                <Link href={`${COMPUTER_SETTINGS}#github`} className={BTN}>
                  Connect GitHub
                </Link>
              </div>
            ) : (
              <>
                <p className="text-xs text-dim">To give it its own bot identity for every project, run this once and install the App it creates:</p>
                <pre className="overflow-x-auto rounded-md border border-line bg-panel p-2 code text-xs">masna github-app create</pre>
              </>
            )}
          </>
        )}
    </div>
  );
  const gateBlock = (
    <>

      {!e ? (
        <div className={PAD}>
          <h3 className="text-[13.5px] font-medium">Auto-merge</h3>
          <p className="text-[13px]">This project does not use enforce mode, so Masna merges nothing. The gate’s graduation report below shows how close each tier is.</p>
          {!can?.config && (
            <>
              <p className="text-xs text-dim">To let graduated tiers merge on their own:</p>
              <pre className="overflow-x-auto rounded-md border border-line bg-panel p-2 code text-xs">masna project set {data.project} --mode enforce</pre>
            </>
          )}
        </div>
      ) : (
        <div className={PAD}>
          <h3 className="text-[13.5px] font-medium">Auto-merge</h3>
          <p className="text-xs text-dim">
            {[
              s.style === 'reviews' ? 'Reviews style (GitHub auto-merge)' : 'Gate style (Masna merges)',
              s.identity === 'app' ? 'signs in as a GitHub App' : `signs in with the token in ${s.tokenEnv ?? data.tokenEnv}`,
              s.mergeMethod ? `${s.mergeMethod} merges` : null,
              s.ciChecks?.length ? `CI that must pass: ${s.ciChecks.join(', ')}` : 'no CI listed',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>

          {data.mode !== 'enforce' ? (
            <p className="text-[13px] text-dim">This project is in {data.mode} mode, so Masna merges nothing. Tier switches take effect once it is in enforce mode.</p>
          ) : k?.on ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-bad-bg px-4 py-3">
              <p className="flex-1">
                {k.scope === 'env'
                  ? 'Auto-merging is stopped by MASNA_KILL_SWITCH on the server. Every PR needs a person until it is unset.'
                  : `Auto-merging is stopped for ${k.scope === 'global' ? 'every project' : data.project}${k.by ? ` by ${k.by}` : ''}${k.at ? ` ${ago(k.at, now)}` : ''}. Every PR needs a person.`}
              </p>
              {k.scope !== 'env' &&
                (can?.killOff ? (
                  <button type="button" disabled={busy} className={BTN} onClick={() => send('/api/kill', { project: k.scope === 'global' ? '*' : data.project, on: false }, 'Auto-merging resumed.')}>
                    Resume auto-merging
                  </button>
                ) : (
                  <span className="text-xs text-dim">Set MASNA_DASHBOARD_PASSWORD to resume from the team dashboard, or run masna kill off.</span>
                ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-[13px]">
              <p className="flex-1">
                Auto-merging is on
                {e.on.length === 0
                  ? ', but no tier is switched on yet, so every PR needs a person.'
                  : e.rulesError || e.problems?.length
                    ? ` for ${e.on.join(' and ')} risk PRs, but nothing merges until the branch rules below are fixed.`
                    : `: ${e.on.join(' and ')} risk PRs merge without a person when their checks pass.`}
              </p>
            </div>
          )}

          {e.rulesError ? (
            <p role="alert" className="text-[13px] text-bad">
              Could not read the branch rules: {shortError(e.rulesError)}. Nothing merges until they can be read.
            </p>
          ) : e.problems?.length ? (
            <div role="alert" className="text-[13px] text-bad">
              <p>The branch rules do not match the {s.style ?? 'gate'} style, so nothing merges:</p>
              <ul className="list-disc pl-5">
                {e.problems.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <ul className="divide-y divide-line rounded-md border border-line">
            {e.tiers
              .filter((t) => t.tier === 'low' || t.tier === 'medium')
              .map((t) => {
                const tier = t.tier as 'low' | 'medium';
                const on = e.on.includes(tier);
                const policyHuman = e.policyAuto && e.policyAuto[tier] !== 'auto';
                return (
                  <li key={tier} className="grid gap-2 p-3 text-[13px] sm:grid-cols-[8rem_1fr_auto] sm:items-center">
                    <span className="font-medium">{TIER_NAME[tier]}</span>
                    <span className="flex flex-col gap-0.5">
                      <span>
                        {policyHuman
                          ? `The repo policy keeps ${TIER_NAME[tier].toLowerCase()} with a person (auto_merge.${tier}: human).`
                          : on
                            ? k?.on
                              ? 'Switched on, but paused while auto-merging is stopped.'
                              : `${TIER_NAME[tier]} merges without a person.`
                            : t.graduates
                              ? 'Graduated. Still needs a person until you switch it on.'
                              : `Needs a person. Not graduated: ${t.why}.`}
                      </span>
                      <span className="mono text-xs text-dim">
                        {t.wouldAutoMerge} would auto-merge · {t.settled}/30 settled · {plural(t.objections, 'objection')} ({(t.objectionRate * 100).toFixed(1)}%) · {plural(t.reverts, 'revert')}
                      </span>
                    </span>
                    {can?.tiers && !policyHuman && (
                      <span className="flex flex-wrap gap-2 sm:justify-end">
                        {on ? (
                          <button type="button" disabled={busy} className={BTN} onClick={() => tierSwitch(tier, false)}>
                            Needs a person
                          </button>
                        ) : (
                          <>
                            <button type="button" disabled={busy} className={BTN} onClick={() => tierSwitch(tier, true)}>
                              Let it auto-merge
                            </button>
                            {!t.graduates && (
                              <button type="button" disabled={busy} className={`${BTN} text-you`} onClick={() => tierSwitch(tier, true, true)}>
                                Force anyway (recorded)
                              </button>
                            )}
                          </>
                        )}
                      </span>
                    )}
                  </li>
                );
              })}
            <li className="grid gap-2 p-3 text-[13px] sm:grid-cols-[8rem_1fr]">
              <span className="font-medium">High risk</span>
              <span className="text-dim">High risk always needs a person.</span>
            </li>
          </ul>

          {e.dropBacks.length > 0 && (
            <div className="text-[13px]">
              <h3 className="text-xs font-semibold">Dropped back</h3>
              <ul className="list-disc pl-5">
                {e.dropBacks.map((d) => (
                  <li key={`${d.tier}-${d.at}`}>
                    {ago(d.at, now)}: the {d.tier} tier, because {d.why} (
                    <Link href={`/p/${enc}/prs/${d.pr}`} className="underline underline-offset-2">
                      #{d.pr}
                    </Link>
                    ).
                  </li>
                ))}
              </ul>
            </div>
          )}
          {e.recent.length > 0 && (
            <details className="text-[13px]">
              <summary className="cursor-pointer text-[13px] text-dim hover:text-ink">Recent enforcement ({e.recent.length})</summary>
              <ul className="mt-1 flex flex-col gap-0.5">
                {e.recent.map((ev) => (
                  <li key={ev.seq}>
                    <span className="text-xs text-dim">{ago(ev.ts, now)}</span> {enforceEventText(ev.type, ev.payload)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {data.graduation && (
        <div className={PAD}>
          <h3 className="text-[13.5px] font-medium">Towards real auto-merge</h3>
          <Graduation tiers={data.graduation.tiers} missedAutomation={data.graduation.missedAutomation} />
        </div>
      )}

    </>
  );
  const afterBlock = reverts.length > 0 ? (
        <div className={PAD}>
          <h3 className="text-[13.5px] font-medium">Recent reverts</h3>
          <ul className="flex flex-col divide-y divide-line text-[13px]">
            {reverts.map((w) => (
              <li key={`${w.pr}-${w.mergeSha}`} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                <Link href={`/p/${enc}/prs/${w.pr}`} className="hover:underline">
                  <span className="mono text-dim">#{w.pr}</span> {w.title}
                </Link>
                <span className="text-xs text-bad">{WATCH_WORDS[w.status]}</span>
                {w.revertPr && (
                  <Link href={`/p/${enc}/prs/${w.revertPr}`} className="text-xs underline underline-offset-2">
                    revert #{w.revertPr}
                  </Link>
                )}
                {w.check && <code className="code text-xs text-dim">{w.check}</code>}
                <span className="ml-auto text-xs text-dim">{ago(w.updatedAt, now)}</span>
              </li>
            ))}
          </ul>
        </div>
  ) : null;
  const stopRow = (
            <Row id="danger" title="Stop auto-merging" hint="Every PR in this project then needs a person, until you resume it. Use it when something looks wrong.">
              {k?.on ? (
                <p className="text-[13px] text-dim">Auto-merging is already stopped. Resume it under Gate and auto-merge.</p>
              ) : e && data.mode === 'enforce' && can?.killOn ? (
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-md border border-bad px-3 py-1.5 text-[13px] font-medium text-bad max-md:py-[11px] hover:bg-bad-bg disabled:opacity-50"
                  onClick={() =>
                    setPending({
                      title: `Stop auto-merging in ${data.project}?`,
                      body: 'Every PR in this project then needs a person, until someone resumes it.',
                      label: 'Stop auto-merging',
                      danger: true,
                      run: () => send('/api/kill', { project: data.project, on: true }, 'Auto-merging is stopped.'),
                    })
                  }
                >
                  Stop auto-merging
                </button>
              ) : (
                <p className="text-[13px] text-dim">Nothing to stop: in {data.mode} mode Masna merges nothing here.</p>
              )}
            </Row>
  );
  const conn = setup.data
    ? connectionSummary(setup.data, data.project, { bot: gh.via === 'app' ? gh.bot : null, linearTeam: data.config.linear?.team || null, board: data.config.board !== null })
    : null;
  // Left out until the checks are in: the row never guesses.
  const connectionsRow = conn ? (
    <div className="flex flex-col gap-2 px-4 py-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
          <span className="font-medium">Connections</span>
          <p className="max-w-[46ch] text-dim">{conn.detail}</p>
        </div>
        <span className={`text-[12.5px] font-semibold ${conn.ok ? 'text-ok' : 'text-bad'}`}>{conn.label}</span>
      </div>
      {conn.problems.length > 0 && (
        <ul className="flex flex-col gap-1">
          {conn.problems.map((p) => (
            <li key={`${p.what}-${p.line}`} className="flex flex-wrap items-baseline gap-x-2 text-dim">
              <Link href={p.href} className="font-medium text-ink underline decoration-line-2 underline-offset-2 hover:decoration-ink">
                {p.what}
              </Link>
              <span className="min-w-0 break-words">{shortError(p.line)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  ) : null;
  const groups: NavGroup[] = [
    { label: data.project, sections: [...PROJECT_SECTIONS.filter((x) => can?.config || x.id === 'gate' || (x.id === 'after' && afterBlock))] },
    { label: 'Connections', sections: [...CONNECTION_SECTIONS.filter((x) => can?.config || x.id === 'github')] },
    { label: 'This computer', href: COMPUTER_SETTINGS, sections: COMPUTER_SECTIONS.map((x) => ({ ...x, href: `${COMPUTER_SETTINGS}#${x.id}` })) },
  ];

  return (
    <div className="flex max-w-[978px] flex-col gap-4">
      <div>
        <h1 className="sr-only">Settings for {data.project}</h1>
        <p className="text-[13px] text-dim">
          Saved to <code className="code">masna.yml</code> for {data.repo}. {MODE_TEXT[data.mode] ?? data.mode}
        </p>
      </div>

      {warnings.length > 0 && (
        <ul role="alert" className="flex flex-col gap-1 rounded-lg bg-bad-bg px-4 py-3 text-[13px]">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
          {(h.failedJobs > 0 || enforceToken) && (
            <li className="flex flex-wrap gap-2 pt-1">
              {enforceToken && can?.config && session && (
                <button
                  type="button"
                  disabled={busy}
                  className={BTN}
                  onClick={async () => {
                    await send(`/api/projects/${enc}/config`, { patch: { enforce: { identity: 'app' } } }, 'Enforce mode now merges as Masna’s bot.');
                    reload();
                  }}
                >
                  Merge as Masna’s bot instead of {data.config.enforce.tokenEnv}
                </button>
              )}
              {h.failedJobs > 0 && can?.retryJobs && (
                <button type="button" disabled={busy} className={BTN} onClick={async () => { await send('/api/jobs/retry', { project: data.project }, 'Retrying.'); reload(); }}>
                  Retry the {plural(h.failedJobs, 'job')}
                </button>
              )}
            </li>
          )}
        </ul>
      )}
      {note && (
        <p role="status" className={`text-[13px] ${note.ok ? 'text-dim' : 'text-bad'}`}>
          {note.text}
        </p>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[190px_minmax(0,1fr)] md:gap-7">
        <SettingsNav groups={groups} />

        <div className="flex min-w-0 flex-col gap-4">
          {can?.config && session ? (
            <ProjectConfig data={data} csrf={session.csrf} onSaved={reload} slots={{ gate: gateBlock, stop: stopRow, after: afterBlock, github: githubBlock, connections: connectionsRow }} />
          ) : (
            <>
              <SettingsSection id="gate" title="Gate and auto-merge">
                {gateBlock}
                {stopRow}
              </SettingsSection>
              {afterBlock && (
                <SettingsSection id="after" title="After merge">
                  {afterBlock}
                </SettingsSection>
              )}
              <SettingsSection id="github" title="GitHub bot" aside="Connections">
                {githubBlock}
              </SettingsSection>
            </>
          )}

        </div>
      </div>

      <ConfirmDialog
        open={pending !== null}
        title={pending?.title ?? ''}
        body={pending?.body ?? ''}
        confirmLabel={pending?.label ?? 'Confirm'}
        danger={pending?.danger}
        onConfirm={async () => {
          const p = pending;
          setPending(null);
          await p?.run();
        }}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
