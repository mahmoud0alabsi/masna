'use client';

import type { TaskDetail } from '@api/types.ts';
import { plural } from '../../lib/words';
import { testsSummary } from '../../lib/testsFirst';

/** The tests written before the build: what they check, their files, and anything done to them since. */
export function TestsFirst({ d }: { d: TaskDetail }) {
  const t = d.tests;
  if (!t) return null;
  const hidden = t.cases.filter((c) => c.hidden).length;
  return (
    <section aria-labelledby="first-h" className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-4">
      <h2 id="first-h" className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold">
        Tests written first
        {t.cases.length > 0 && (
          <span className="text-xs font-normal text-dim">
            {plural(t.cases.length, 'test')}
            {hidden > 0 && `, ${hidden} hidden from the builder`}
          </span>
        )}
      </h2>
      <p className="text-sm text-dim">{testsSummary(t)}</p>
      {t.concerns?.length ? (
        <div className="rounded-md border border-st-needs/40 bg-st-needs/10 px-3 py-2 text-sm">
          <p className="font-medium">The second reviewer still sees these after the rewrite:</p>
          <ul className="mt-1 list-disc pl-5">
            {t.concerns.map((c, i) => (
              <li key={`${i}-${c}`}>{c}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {t.waiting?.disputes?.length ? (
        <ul className="flex flex-col gap-1 rounded-md border border-st-needs/40 bg-st-needs/10 px-3 py-2 text-sm">
          {t.waiting.disputes.map((x) => (
            <li key={x.test}>
              <span className="font-medium">{x.test}</span>: {x.reason}
            </li>
          ))}
        </ul>
      ) : null}
      {t.cases.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          {t.cases.map((c, i) => (
            <li key={`${c.name}-${i}`}>
              {c.name}
              {c.hidden && <span className="ml-2 rounded-full bg-raise px-2 text-xs text-dim">hidden</span>}
            </li>
          ))}
        </ul>
      )}
      {t.files.map((f) => (
        <details key={f.path} className="rounded-md border border-line">
          <summary className="flex min-w-0 cursor-pointer items-center gap-2 px-3 py-1.5 text-xs">
            <code className="code truncate" title={f.path}>
              {f.path}
            </code>
            {f.hidden && <span className="shrink-0 text-dim">hidden</span>}
          </summary>
          <pre className="code max-h-96 overflow-auto border-t border-line bg-raise px-3 py-2 text-xs">{f.content}</pre>
        </details>
      ))}
      {t.restored.length > 0 && <p className="text-xs text-st-needs">An agent changed a locked test and Masna put it back: {t.restored.join(', ')}.</p>}
    </section>
  );
}
