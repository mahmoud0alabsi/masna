'use client';

// The Activity tab of Insights: what happened in the project, in plain sentences, newest first.

import Link from 'next/link';
import type { LedgerView } from '@api/types.ts';
import { pillTab } from '../../lib/chip';
import { insightsHref } from '../../lib/route';
import { activityItems, byDay, filterActivity, type ActivityItem, type KindFilter, type Part, type Who, type WhoFilter } from '../../lib/activity';
import { useSession } from '../LiveProvider';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { BLOCK, BLOCK_TITLE } from './Spend';

const KINDS: { key: KindFilter; label: string }[] = [
  { key: 'everything', label: 'Everything' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'prs', label: 'Pull requests' },
  { key: 'settings', label: 'Settings changes' },
];
const WHOS: { key: WhoFilter; label: string }[] = [
  { key: 'you', label: 'By you' },
  { key: 'agents', label: 'By agents' },
  { key: 'factory', label: 'By Masna' },
];

// Who did it, as a coloured dot beside the name: the colours of the workflow's three lanes.
export const WHO: Record<Who, { dot: string; label: string }> = {
  you: { dot: 'bg-you', label: 'You' },
  agent: { dot: 'bg-agent', label: 'Agent' },
  factory: { dot: 'bg-masna', label: 'Masna' },
  source: { dot: 'bg-faint', label: 'GitHub or Linear' },
};

const pill = (on: boolean) => pillTab(on);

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
  const w = WHO[item.who];
  const time = new Date(item.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <li className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5 border-t border-line px-4 py-2.5 text-[13px] sm:grid-cols-[4.25rem_7.5rem_minmax(0,1fr)_auto]">
      <time dateTime={item.ts} title={new Date(item.ts).toLocaleString()} className="mono text-xs whitespace-nowrap text-faint">
        {time}
      </time>
      <span className="flex items-center gap-2 text-dim max-sm:col-start-2">
        {/* A finished step is green; otherwise the dot is the colour of who did it. */}
        <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${item.good ? 'bg-ok' : w.dot}`} />
        <span className="truncate">{w.label}</span>
      </span>
      <p className="min-w-0 leading-relaxed break-words max-sm:col-start-2">
        <Sentence parts={item.parts} />
      </p>
      {item.link && (
        <Link href={item.link.href} className="text-xs text-dim hover:text-ink hover:underline max-sm:col-start-2">
          {item.link.label}
        </Link>
      )}
    </li>
  );
}

export function Activity({ project, onLedger }: { project: string; onLedger?: () => void }) {
  const enc = encodeURIComponent(project);
  const { session } = useSession();
  const now = useNow(60_000);
  const [kind, setKind] = useQueryParam('show', 'everything');
  const [who, setWho] = useQueryParam('by', 'anyone');
  const { data, error } = useApi<LedgerView>(`/api/ledger?project=${enc}`, { project, jobs: true });

  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading activity…" layout="list" />;

  const all = activityItems(data.events, project, session?.actor ?? null);
  const shown = filterActivity(all, kind as KindFilter, who as WhoFilter);
  const days = byDay(shown, now);

  return (
    <div className="flex flex-col gap-4">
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
        <div className={BLOCK}>
          {days.map((d, i) => (
            <section key={d.label} aria-label={d.label} className={i > 0 ? 'border-t border-line' : ''}>
              <h2 className={`px-4 pt-3.5 pb-2.5 ${BLOCK_TITLE}`}>{d.label}</h2>
              <ul>
                {d.items.map((item) => (
                  <Row key={item.id} item={item} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <p className="text-xs text-faint">
        Shows the latest {data.events.length} entries. The{' '}
        <Link
          href={insightsHref(project, 'ledger')}
          onClick={(e) => {
            // Already on Insights: switch the tab in place instead of loading the page again.
            if (!onLedger) return;
            e.preventDefault();
            onLedger();
          }}
          className="underline underline-offset-2 hover:text-ink"
        >
          ledger
        </Link>{' '}
        keeps the full, tamper-evident record.
      </p>
    </div>
  );
}
