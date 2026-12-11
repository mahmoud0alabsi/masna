'use client';

import Link from 'next/link';
import type { SpendView } from '@api/types.ts';
import { sourceLabel, spendText } from '../../lib/format';
import { State } from '../State';
import { useApi } from '../useApi';
import { useRoute } from '../useRoute';

type Total = SpendView['summary']['total'];
const CARD = 'flex flex-col gap-2 rounded-lg border border-line bg-panel p-4';
const H2 = 'text-sm font-semibold';

function Rows({ head, rows }: { head: string; rows: { key: string; name: React.ReactNode; total: Total }[] }) {
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-dim">
        <tr>
          <th scope="col" className="py-1 font-medium">{head}</th>
          <th scope="col" className="py-1 text-right font-medium">Spend</th>
          <th scope="col" className="hidden py-1 text-right font-medium sm:table-cell">Calls</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t border-line">
            <td className="py-1.5 pr-3">{r.name}</td>
            <td className={`py-1.5 text-right font-mono text-xs ${r.total.unknownCalls ? 'text-amber' : ''}`}>{spendText(r.total)}</td>
            <td className="hidden py-1.5 text-right font-mono text-xs text-dim sm:table-cell">{r.total.calls}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Spend() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const enc = project ? encodeURIComponent(project) : '';
  const { data, error } = useApi<SpendView>(project ? `/api/projects/${enc}/spend` : null, { project: project ?? undefined, runs: true });

  if (!route) return <State kind="loading" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading spend…" />;

  const s = data.summary;
  const max = Math.max(...s.months.map((m) => m.total.usd), 0);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold">Spend</h1>
        <p className="text-xs text-dim">Model spend recorded by the factory. Show only: no limits, no alerts.</p>
      </div>

      <section aria-labelledby="month-h" className={CARD}>
        <h2 id="month-h" className={H2}>
          This month <span className="font-mono text-xs font-normal text-dim">{s.month}</span>
        </h2>
        {s.total.calls === 0 ? (
          <p className="text-sm text-dim">No model spend recorded this month.</p>
        ) : (
          <>
            <p className="font-mono text-2xl">{spendText(s.total)}</p>
            <p className="text-xs text-dim">{s.total.calls} calls</p>
          </>
        )}
      </section>

      {s.total.calls > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          <section aria-labelledby="kind-h" className={CARD}>
            <h2 id="kind-h" className={H2}>
              By kind
            </h2>
            <Rows
              head="Kind"
              rows={Object.entries(s.bySource)
                .sort((a, b) => b[1].usd - a[1].usd)
                .map(([k, t]) => ({ key: k, name: sourceLabel(k), total: t }))}
            />
          </section>
          <section aria-labelledby="task-h" className={CARD}>
            <h2 id="task-h" className={H2}>
              By task
            </h2>
            {s.byTask.length === 0 ? (
              <p className="text-sm text-dim">No task spend this month.</p>
            ) : (
              <Rows
                head="Task"
                rows={s.byTask.slice(0, 20).map((t) => ({
                  key: String(t.taskId),
                  name: (
                    <Link href={`/p/${encodeURIComponent(t.project)}/tasks/${t.taskId}`} className="hover:underline">
                      <span className="font-mono text-dim">#{t.taskId}</span> {t.title}
                    </Link>
                  ),
                  total: t.total,
                }))}
              />
            )}
          </section>
        </div>
      )}

      <section aria-labelledby="months-h" className={CARD}>
        <h2 id="months-h" className={H2}>
          Last 6 months
        </h2>
        <ul className="flex flex-col gap-1.5">
          {s.months.map((m) => (
            <li key={m.month} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3 text-sm">
              <span className="font-mono text-xs text-dim">{m.month}</span>
              <span className="h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
                <span className="block h-full rounded-full bg-teal" style={{ width: `${max ? Math.max(m.total.usd > 0 ? 2 : 0, (m.total.usd / max) * 100) : 0}%` }} />
              </span>
              <span className={`text-right font-mono text-xs ${m.total.unknownCalls ? 'text-amber' : ''}`}>{m.total.calls ? spendText(m.total) : <span className="text-dim">none</span>}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-dim">Dollars come from the agent runner or the price table in factory.yml. Calls with no known price show their tokens instead.</p>
      </section>
    </div>
  );
}
