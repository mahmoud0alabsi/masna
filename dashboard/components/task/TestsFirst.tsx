'use client';

import { ChevronRight } from 'lucide-react';
import type { TaskDetail } from '@api/types.ts';
import { plural } from '../../lib/words';
import { testsSummary } from '../../lib/testsFirst';

/**
 * The tests written before the build: where they stand, what they check, their files, and
 * anything done to them since. The heading is the caller's: the Proof tab's group, or the Review
 * tab while the tests themselves wait for the person.
 */
export function TestsFirstBody({ d, folded }: { d: TaskDetail; /** The list of tests and their files stays closed until asked for: on the Proof tab it is evidence, not the thing to read. */ folded?: boolean }) {
  const t = d.tests;
  if (!t) return null;
  const list = (
    <>
      {t.cases.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {t.cases.map((c, i) => (
            <li key={`${c.name}-${i}`}>
              {c.name}
              {c.hidden && <span className="ml-2 rounded-full bg-sunk px-2 text-xs text-dim">hidden</span>}
            </li>
          ))}
        </ul>
      )}
      {t.files.length > 0 && (
        <ul className="overflow-hidden rounded-[10px] bg-panel ring-1 ring-line ring-inset">
          {t.files.map((f, i) => (
            <li key={f.path} className={i ? 'border-t border-line' : undefined}>
              <details>
                <summary className="flex min-w-0 cursor-pointer items-center gap-2 px-3 py-2 text-xs hover:bg-sunk">
                  <code className="code truncate" title={f.path}>
                    {f.path}
                  </code>
                  {f.hidden && <span className="shrink-0 text-dim">hidden</span>}
                </summary>
                <pre className="code max-h-96 overflow-auto border-t border-line bg-sunk px-3 py-2 text-xs">{f.content}</pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </>
  );
  const some = t.cases.length > 0 || t.files.length > 0;
  return (
    <div className="flex flex-col gap-2.5 border-t border-line pt-[11px] text-[13px]">
      <p className="text-dim">{testsSummary(t)}</p>
      {t.concerns?.length ? (
        <div className="rounded-md bg-you-bg px-3 py-2">
          <p className="font-medium">The second reviewer still sees these after the rewrite:</p>
          <ul className="mt-1 list-disc pl-5">
            {t.concerns.map((c, i) => (
              <li key={`${i}-${c}`}>{c}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {t.waiting?.disputes?.length ? (
        <ul className="flex flex-col gap-1 rounded-md bg-you-bg px-3 py-2">
          {t.waiting.disputes.map((x) => (
            <li key={x.test}>
              <span className="font-medium">{x.test}</span>: {x.reason}
            </li>
          ))}
        </ul>
      ) : null}
      {some && !folded && list}
      {some && folded && (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 text-dim hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
            {[t.cases.length ? plural(t.cases.length, 'test') : '', t.files.length ? plural(t.files.length, 'file') : ''].filter(Boolean).join(' in ')}
          </summary>
          <div className="flex flex-col gap-2.5 pt-1.5">{list}</div>
        </details>
      )}
      {t.restored.length > 0 && <p className="text-xs text-you">An agent changed a locked test and Masna put it back: {t.restored.join(', ')}.</p>}
    </div>
  );
}

/** The same under its own heading, for the Review tab while the tests wait for the person. */
export function TestsFirst({ d }: { d: TaskDetail }) {
  const t = d.tests;
  if (!t) return null;
  const hidden = t.cases.filter((c) => c.hidden).length;
  return (
    <section aria-labelledby="first-h">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="first-h" className="text-[13px] font-[550]">
          Tests written first
        </h3>
        {t.cases.length > 0 && (
          <span className="text-xs text-dim">
            {plural(t.cases.length, 'test')}
            {hidden > 0 && `, ${hidden} hidden from the builder`}
          </span>
        )}
      </div>
      <TestsFirstBody d={d} />
    </section>
  );
}
