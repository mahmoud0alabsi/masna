'use client';

// What the person asked for. Beside a plan it is the reference to compare the plan against:
// smaller, dimmer, and it stays in view while the plan scrolls. Alone (no plan yet, or none at
// all) it is the page's text.

import type { TaskDetail } from '@api/types.ts';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ago } from '../../lib/format';
import { keepLines } from '../../lib/plan';
import { externalLabel, safeHttp } from '../../lib/words';
import { PlanProse } from './PlanProse';

export function RequestTab({ t, now, workflow, side = false }: {
  t: TaskDetail['task'];
  now: number;
  /** The workflow the task runs under, with where to read it. */
  workflow?: { name: string; href: string };
  /** Shown beside (or under) a plan rather than alone. */
  side?: boolean;
}) {
  const linear = safeHttp(t.linearUrl);
  const from = t.source === 'linear' ? 'Linear' : t.source === 'github' ? 'the GitHub board' : t.source === 'pr' ? 'your pull request' : 'the dashboard';
  const card = externalLabel(t);
  // A task asked for somewhere else is "from" there; one asked for here and copied out is "synced to" there.
  const outside = t.source === 'linear' || t.source === 'github';
  // Under a plan a long request folds after a few lines; whether it is long is measured, not guessed.
  const box = useRef<HTMLDivElement>(null);
  const [whole, setWhole] = useState(false);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || !side) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 8);
    check();
    const watch = new ResizeObserver(check);
    watch.observe(el);
    return () => watch.disconnect();
  }, [side, t.body, whole]);
  const text = t.body.trim() ? keepLines(t.body.trim()) : '';
  return (
    <section aria-labelledby="request" className="flex min-h-0 flex-col gap-2">
      <h3 id="request" className={`scroll-mt-24 ${side ? 'text-[12.5px] font-medium text-dim' : 'text-[13px] font-[550]'}`}>
        Your request
      </h3>
      {!text ? (
        <p className="text-[13px] text-dim">(no description)</p>
      ) : side ? (
        <>
          {/* Folded under the plan; beside it the whole request is there and scrolls on its own. */}
          <div
            ref={box}
            // Reachable by keyboard while part of it is out of view.
            tabIndex={cut && !whole ? 0 : undefined}
            role={cut && !whole ? 'group' : undefined}
            aria-label={cut && !whole ? 'The text of your request' : undefined}
            className={`min-h-0 [scrollbar-color:var(--line-2)_transparent] [scrollbar-width:thin] @[760px]/pr:max-h-none @[760px]/pr:overflow-y-auto @[760px]/pr:pr-2 @[760px]/pr:[mask-image:none] ${
              whole ? '' : `max-h-[13.5rem] overflow-hidden ${cut ? '[mask-image:linear-gradient(to_bottom,#000_70%,transparent)]' : ''}`
            }`}
          >
            <PlanProse size="small" text={text} />
          </div>
          {cut && !whole && (
            <button type="button" onClick={() => setWhole(true)} className="sf-tap self-start rounded-sm text-[12.5px] text-masna underline underline-offset-2 @[760px]/pr:hidden">
              Show the whole request
            </button>
          )}
        </>
      ) : (
        <PlanProse text={text} />
      )}
      <p className="text-xs leading-[1.5] text-dim">
        From {from}, <time dateTime={t.createdAt} title={new Date(t.createdAt).toLocaleString()}>{ago(t.createdAt, now)}</time>.
        {card && (
          <>
            {' '}
            {outside ? 'It is ' : 'Synced to '}
            {linear ? (
              <a href={linear} target="_blank" rel="noreferrer" className="text-masna underline underline-offset-2">
                {card}
              </a>
            ) : (
              card
            )}
            .
          </>
        )}
        {workflow && (
          <>
            {' '}
            Runs under the{' '}
            <Link href={workflow.href} className="text-masna underline underline-offset-2" title="The workflow this task runs under, fixed when it was created">
              {workflow.name} workflow
            </Link>
            .
          </>
        )}
      </p>
    </section>
  );
}
