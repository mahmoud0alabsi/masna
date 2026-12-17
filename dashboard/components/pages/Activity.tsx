'use client';

import { Check } from 'lucide-react';
import Link from 'next/link';
import type { LedgerView } from '@api/types.ts';
import { activityItems, byDay, filterActivity, type ActivityItem, type KindFilter, type Part, type Who, type WhoFilter } from '../../lib/activity';
import { useSession } from '../LiveProvider';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';

const KINDS: { key: KindFilter; label: string }[] = [
  { key: 'everything', label: 'Everything' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'prs', label: 'Pull requests' },
  { key: 'settings', label: 'Settings changes' },
];
const WHOS: { key: WhoFilter; label: string }[] = [
  { key: 'you', label: 'By you' },
  { key: 'agents', label: 'By agents' },
  { key: 'factory', label: 'By the factory' },
];

// The same letters and colours as the workflow cards: You, Agent, Factory, Source.
export const BADGE: Record<Who, { letter: string; cls: string; label: string }> = {
  you: { letter: 'Y', cls: 'bg-amber text-on-accent', label: 'You' },
  agent: { letter: 'A', cls: 'bg-violet text-on-accent', label: 'An agent' },
  factory: { letter: 'F', cls: 'bg-st-working text-on-accent', label: 'The factory' },
  source: { letter: 'S', cls: 'bg-st-idle text-on-accent', label: 'GitHub or Linear' },
};

const PILL = 'h-8 rounded-full border px-3.5 text-sm';
const pill = (on: boolean) => `${PILL} ${on ? 'border-ink bg-ink text-bg' : 'border-line bg-panel text-ink hover:bg-raise'}`;

function Sentence({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          <span key={i}>{p}</span>
        ) : (
          <strong key={i} className="font-semibold">
            {p.b}
          </strong>
        ),
      )}
    </>
  );
}

function Row({ item }: { item: ActivityItem }) {
  const b = BADGE[item.who];
  const time = new Date(item.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <li className="grid grid-cols-[4.5rem_1.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 border-t border-line px-5 py-3 sm:grid-cols-[4.5rem_1.5rem_minmax(0,1fr)_auto]">
      <time dateTime={item.ts} title={new Date(item.ts).toLocaleString()} className="pt-0.5 text-sm whitespace-nowrap text-dim tabular-nums">
        {time}
      </time>
      <span
        aria-label={item.good ? `${b.label}, done` : b.label}
        title={b.label}
        className={`grid size-6 place-items-center rounded-md text-xs font-bold ${item.good ? 'bg-st-done text-on-accent' : b.cls}`}
      >
        {item.good ? <Check className="size-3.5" strokeWidth={3} /> : b.letter}
      </span>
      <p className="min-w-0 pt-0.5 text-sm leading-relaxed break-words">
        <Sentence parts={item.parts} />
      </p>
      {item.link && (
        <Link href={item.link.href} className="col-start-3 text-sm text-dim hover:text-ink hover:underline sm:col-start-auto sm:pt-0.5">
          {item.link.label}
        </Link>
      )}
    </li>
  );
}

export function Activity() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const enc = project ? encodeURIComponent(project) : '';
  const { session } = useSession();
  const now = useNow(60_000);
  const [kind, setKind] = useQueryParam('show', 'everything');
  const [who, setWho] = useQueryParam('by', 'anyone');
  const { data, error } = useApi<LedgerView>(project ? `/api/ledger?project=${enc}` : null, { project: project ?? undefined, jobs: true });

  if (!route || !project) return <State kind="loading" layout="list" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading activity…" layout="list" />;

  const all = activityItems(data.events, project, session?.actor ?? null);
  const shown = filterActivity(all, kind as KindFilter, who as WhoFilter);
  const days = byDay(shown, now);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
        <p className="text-sm text-dim">Everything that happened in {project}, newest first.</p>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <button key={k.key} type="button" aria-pressed={kind === k.key} onClick={() => setKind(k.key)} className={pill(kind === k.key)}>
              {k.label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Done by" className="flex flex-wrap gap-1.5">
          {WHOS.map((w) => (
            <button key={w.key} type="button" aria-pressed={who === w.key} onClick={() => setWho(who === w.key ? 'anyone' : w.key)} className={pill(who === w.key)}>
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {days.length === 0 ? (
        <State kind="empty" text={all.length ? 'Nothing matches these filters.' : `Nothing has happened in ${project} yet.`} />
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-panel">
          {days.map((d, i) => (
            <section key={d.label} aria-label={d.label} className={i > 0 ? 'border-t border-line' : ''}>
              <h2 className="px-5 pt-4 pb-2 text-sm font-semibold">{d.label}</h2>
              <ul>
                {d.items.map((item) => (
                  <Row key={item.id} item={item} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <p className="text-xs text-dim">
        Shows the latest {data.events.length} entries. The{' '}
        <Link href={`/p/${enc}/ledger`} className="underline underline-offset-2 hover:text-ink">
          ledger
        </Link>{' '}
        keeps the full, tamper-evident record.
      </p>
    </div>
  );
}
