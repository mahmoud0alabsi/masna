'use client';

// A project's pipeline as a map: the task path (request → PR) and the path every PR takes
// (gate → merge → watch). Each stage shows what it does, who acts, this project's settings, what
// sits there now and the last 30 days. Click a stage for the details.

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { PipelineStage, PipelineStageId, PipelineView } from '@api/types.ts';
import { ago, durationText, usd } from '../../lib/format';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';

const CARD = 'flex flex-col gap-3 rounded-lg border border-line bg-panel p-4';
const H2 = 'text-sm font-semibold';
const LINK = 'underline decoration-line underline-offset-2 hover:decoration-ink';

const ACTOR: Record<PipelineStage['actor'], { label: string; cls: string }> = {
  you: { label: 'you', cls: 'border-st-needs/50 text-st-needs' },
  agent: { label: 'agent', cls: 'border-st-working/50 text-st-working' },
  factory: { label: 'factory', cls: 'border-line text-dim' },
};

function StageCard({ s, selected, onSelect }: { s: PipelineStage; selected: boolean; onSelect: () => void }) {
  const stuck = s.now.filter((i) => i.stuck).length;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`flex min-w-0 flex-1 flex-col gap-1.5 rounded-md border px-3 py-2 text-left transition-colors ${
        selected ? 'border-st-working bg-raise' : 'border-line hover:bg-raise'
      } ${s.on ? '' : 'opacity-50'}`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{s.title}</span>
        <span className={`rounded border px-1 text-[10px] uppercase tracking-wide ${s.on ? ACTOR[s.actor].cls : 'border-line text-dim'}`}>{s.on ? ACTOR[s.actor].label : 'off'}</span>
      </span>
      <span className="flex items-baseline gap-2 text-xs">
        <span className={s.now.length ? 'text-st-working' : 'text-dim'}>
          <span className="mono">{s.now.length}</span> now
        </span>
        {stuck > 0 && (
          <span className="text-st-stuck">
            <span className="mono">{stuck}</span> stuck
          </span>
        )}
      </span>
      <span className="text-xs text-dim">
        <span className="mono">{s.stats.runs}</span> {s.stats.label}
        {s.stats.medianMs !== null ? ` · ~${durationText(s.stats.medianMs)}` : ''}
      </span>
    </button>
  );
}

function Arrow() {
  return (
    <span aria-hidden className="hidden shrink-0 self-center text-dim md:block">
      →
    </span>
  );
}

function itemHref(project: string, kind: 'task' | 'pr', ref: number) {
  return `/p/${encodeURIComponent(project)}/${kind === 'task' ? 'tasks' : 'prs'}/${ref}`;
}

function Detail({ s, project, days, now, mine }: { s: PipelineStage; project: string; days: number; now: number; mine: boolean }) {
  const rate = s.stats.runs && s.stats.ok !== s.stats.runs ? Math.round((s.stats.ok / s.stats.runs) * 100) : null;
  return (
    <section aria-labelledby="stage-h" className={CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="stage-h" className="text-base font-semibold">
          {s.title}
        </h2>
        <span className="text-xs text-dim">
          {s.path === 'task' ? 'Tasks the factory builds' : mine ? 'Your PRs and the factory\u2019s' : 'Every PR on the repository'} · done by {ACTOR[s.actor].label}
        </span>
      </div>
      <p className="text-sm">{s.does}</p>
      {!s.on && s.off && <p className="rounded-md border border-line px-3 py-2 text-sm text-dim">Off: {s.off}</p>}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-dim">Settings for this project</h3>
          <dl className="divide-y divide-line rounded-md border border-line text-sm">
            {s.config.map((c) => (
              <div key={c.label} className="grid grid-cols-[9rem_1fr_auto] items-baseline gap-2 px-3 py-1.5">
                <dt className="text-xs text-dim">{c.label}</dt>
                <dd className="mono min-w-0 break-words text-xs">{c.value}</dd>
                <dd className="text-xs">
                  {c.edit === 'policy' ? (
                    <span className="text-dim" title="Lives in .factory/policy.yml in the repository; change it with a reviewed PR.">
                      policy.yml
                    </span>
                  ) : c.edit ? (
                    <Link href={c.edit} className={`text-dim ${LINK}`}>
                      Edit
                    </Link>
                  ) : null}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-dim">Last {days} days</h3>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span>
              <span className="mono">{s.stats.runs}</span> <span className="text-dim">{s.stats.label}</span>
            </span>
            {rate !== null && (
              <span>
                <span className="mono">{rate}%</span> <span className="text-dim">succeeded</span>
              </span>
            )}
            {s.stats.medianMs !== null && (
              <span>
                <span className="mono">{durationText(s.stats.medianMs)}</span> <span className="text-dim">typical {s.id === 'approve' ? 'wait for you' : 'time'}</span>
              </span>
            )}
            {s.stats.costUsd !== null && (
              <span>
                <span className="mono">{usd(s.stats.costUsd)}</span> <span className="text-dim">cost</span>
              </span>
            )}
            {s.stats.stuck > 0 && (
              <span className="text-st-stuck">
                <span className="mono">{s.stats.stuck}</span> stuck
              </span>
            )}
          </p>
          {s.breakdown.length > 0 && (
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-dim">
              {s.breakdown.map((b) => (
                <span key={b.label}>
                  <span className="mono text-ink">{b.n}</span> {b.label}
                </span>
              ))}
            </p>
          )}
          <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-dim">Here now</h3>
          {s.now.length === 0 ? (
            <p className="text-sm text-dim">Nothing.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {s.now.slice(0, 10).map((i) => (
                <li key={`${i.kind}-${i.ref}`} className="flex items-baseline gap-2">
                  <Link href={itemHref(project, i.kind, i.ref)} className={`min-w-0 flex-1 truncate ${LINK}`}>
                    <span className="mono text-xs text-dim">{i.kind === 'task' ? `task #${i.ref}` : `#${i.ref}`}</span> {i.title}
                  </Link>
                  <span className={`shrink-0 text-xs ${i.stuck ? 'text-st-stuck' : 'text-dim'}`}>{i.stuck ? `stuck: ${i.stuck}`.slice(0, 60) : (i.note ?? (i.since ? ago(i.since, now) : ''))}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {s.recent.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-dim">Latest</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {s.recent.map((r, i) => (
              <li key={`${r.kind}-${r.ref}-${i}`} className="flex items-baseline gap-2">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${r.ok === null ? 'bg-line' : r.ok ? 'bg-st-done' : 'bg-st-stuck'}`} aria-label={r.ok === null ? '' : r.ok ? 'succeeded' : 'failed'} />
                <Link href={itemHref(project, r.kind, r.ref)} className={`min-w-0 flex-1 truncate ${LINK}`}>
                  <span className="mono text-xs text-dim">{r.kind === 'task' ? `task #${r.ref}` : `#${r.ref}`}</span> {r.title}
                </Link>
                <span className="shrink-0 text-xs text-dim">
                  {r.note} · {r.at ? ago(r.at, now) : ''}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-dim">Open a task or PR to see its full log and the agent transcripts.</p>
        </div>
      )}
    </section>
  );
}

export function Pipeline() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const enc = project ? encodeURIComponent(project) : '';
  const { data, error } = useApi<PipelineView>(project ? `/api/projects/${enc}/pipeline` : null, { project: project ?? undefined, runs: true, jobs: true });
  const now = useNow(30_000);
  const [selected, setSelected] = useState<PipelineStageId | null>(null);
  useEffect(() => {
    const h = location.hash.slice(1) as PipelineStageId;
    if (h) setSelected(h);
  }, []);
  if (error && !data) return <State kind="error" text={error} />;
  if (!data || !project) return <State kind="loading" text="Loading the pipeline…" />;

  const task = data.stages.filter((s) => s.path === 'task');
  const shared = data.stages.filter((s) => s.path === 'both');
  const pick = (id: PipelineStageId) => {
    setSelected(id === selected ? null : id);
    history.replaceState(null, '', id === selected ? location.pathname : `#${id}`);
  };
  const current = data.stages.find((s) => s.id === selected) ?? null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-semibold">Pipeline</h1>
        <p className="text-xs text-dim">
          {data.repo} · numbers cover the last {data.days} days · click a stage for its settings and history
        </p>
      </div>
      {data.policyError && <p className="text-sm text-st-stuck">The policy could not be read, so some settings are missing: {data.policyError}</p>}

      <section aria-label="Pipeline map" className={CARD}>
        <div className="flex flex-col gap-1">
          <h2 className={H2}>Tasks the factory builds</h2>
          <p className="text-xs text-dim">From your request to an open pull request.</p>
        </div>
        <div className="flex flex-col gap-2 md:flex-row">
          {task.map((s, i) => (
            <div key={s.id} className="contents">
              {i > 0 && <Arrow />}
              <StageCard s={s} selected={selected === s.id} onSelect={() => pick(s.id)} />
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-dim">
          <span aria-hidden className="hidden md:inline">↓</span>
          <span>
            {data.prs === 'mine'
              ? 'Its pull request joins the ones you open by hand. Collaborators\u2019 and bots\u2019 PRs are left to people.'
              : 'Its pull request joins every other PR on the repository: yours opened by hand, collaborators\u2019, and bots\u2019 such as Dependabot.'}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <h2 className={H2}>{data.prs === 'mine' ? 'Your pull requests' : 'Every pull request'}</h2>
          <p className="text-xs text-dim">Judged, merged, and watched after it lands on the default branch.</p>
        </div>
        <div className="flex flex-col gap-2 md:flex-row">
          {shared.map((s, i) => (
            <div key={s.id} className="contents">
              {i > 0 && <Arrow />}
              <StageCard s={s} selected={selected === s.id} onSelect={() => pick(s.id)} />
            </div>
          ))}
        </div>
        <p className="flex flex-wrap gap-3 text-xs text-dim">
          <span>
            <span className={`rounded border px-1 text-[10px] uppercase ${ACTOR.you.cls}`}>you</span> waits for you
          </span>
          <span>
            <span className={`rounded border px-1 text-[10px] uppercase ${ACTOR.agent.cls}`}>agent</span> an AI agent in a container
          </span>
          <span>
            <span className={`rounded border px-1 text-[10px] uppercase ${ACTOR.factory.cls}`}>factory</span> the factory on its own
          </span>
          <span>
            <span className="rounded border border-line px-1 text-[10px] uppercase">off</span> not used in this project
          </span>
        </p>
      </section>

      {current ? (
        <Detail s={current} project={project} days={data.days} now={now} mine={data.prs === 'mine'} />
      ) : (
        <p className="text-sm text-dim">Pick a stage to see what it does, this project’s settings for it, what is there now and its last {data.days} days.</p>
      )}
    </div>
  );
}
