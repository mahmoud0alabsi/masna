'use client';

// The larger pieces of the Proof tab: one step of the plan checklist, and the before and after
// pictures of the visual check.

import { ChevronRight } from 'lucide-react';
import { useRef, useState } from 'react';
import type { TaskDetail } from '@api/types.ts';
import { shotViews } from '../../lib/proof';
import { InlineMarkdown } from '../Markdown';
import { StatusIcon, type Mark } from './parts';

type Proof = NonNullable<TaskDetail['proof']>;
type Row = NonNullable<Proof['checklist']>[number];
type Shots = Extract<NonNullable<Proof['screenshots']>, { shots: unknown }>;

const STEP: Record<Row['status'], [Mark, string]> = {
  done: ['done', 'Done'],
  changed: ['changed', 'Changed on purpose'],
  partial: ['warn', 'Partly done'],
  not_done: ['failed', 'Not done'],
  missing: ['failed', 'Not mentioned by the reviewer'],
  unverified: ['unverified', 'Claimed done, not verified'],
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

const Unverified = ({ check }: { check: { ok: boolean; reason?: string } }) => (check.ok ? null : <span className="text-bad"> not verified: {check.reason}</span>);

/** One step of the plan with what the reviewer said of it; it opens to the code and tests cited. */
export function Step({ c }: { c: Row }) {
  const [mark, word] = STEP[c.status];
  const unchecked = [...c.where, ...c.tests].filter((x) => !x.check.ok).length;
  const meta = [c.where.length ? plural(c.where.length, 'place') : '', c.tests.length ? plural(c.tests.length, 'test') : ''].filter(Boolean).join(' · ');
  const empty = !c.where.length && !c.tests.length && !c.reason;
  const head = (
    <>
      <StatusIcon mark={mark} label={word} />
      <span className="min-w-0 flex-1 text-[13px] leading-5 break-words">
        <InlineMarkdown text={c.text} />
        <span className="block text-[11.5px] text-dim">
          {c.status !== 'done' && <b className={`font-semibold ${mark === 'failed' ? 'text-bad' : 'text-you'}`}>{word}{meta ? ' · ' : ''}</b>}
          {meta}
          {unchecked > 0 && <span className="text-bad"> · {unchecked} not verified</span>}
        </span>
      </span>
    </>
  );
  if (empty) return <li className="flex gap-2.5 border-t border-line px-3 py-2.5 first:border-t-0">{head}</li>;
  return (
    <li className="border-t border-line first:border-t-0">
      <details open={c.status !== 'done' || unchecked > 0} className="group">
        <summary className="flex cursor-pointer list-none gap-2.5 px-3 py-2.5 hover:bg-sunk focus-visible:outline-2 focus-visible:-outline-offset-2! focus-visible:outline-main [&::-webkit-details-marker]:hidden">
          {head}
          <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-dim transition-transform group-open:rotate-90" />
        </summary>
        <div className="flex flex-col gap-1 pr-3.5 pb-3 pl-[42px] text-xs">
          {c.reason && (
            <p className="rounded-md border border-line px-2.5 py-2 text-[12.5px]">
              <InlineMarkdown text={c.reason} />
            </p>
          )}
          {c.where.length > 0 && <p className="mt-1 text-[11px] font-semibold text-dim">Code</p>}
          {c.where.map((w, i) => (
            <p key={i} className="mono flex flex-wrap justify-between gap-x-3">
              <span className="min-w-0 break-all">{w.file}</span>
              <span className="min-w-0 text-dim [overflow-wrap:anywhere]">
                {w.lines[0]}–{w.lines[1]}
                <Unverified check={w.check} />
              </span>
            </p>
          ))}
          {c.tests.length > 0 && <p className="mt-1 text-[11px] font-semibold text-dim">Shown by</p>}
          {c.tests.length > 0 && (
            <ul className="list-disc pl-4 text-[12.5px]">
              {c.tests.map((t, i) => (
                <li key={i}>
                  {t.name}
                  <Unverified check={t.check} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </li>
  );
}

function Segmented<T extends string | number>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full flex-wrap rounded-md bg-sunk p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)} className={`rounded px-2.5 py-1 text-xs ${v === value ? 'bg-panel font-medium text-ink ring-1 ring-line-2' : 'text-dim hover:text-ink'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** The pictures of one screen at one width, before and after; a picture opens full size. */
export function Screens({ taskId, s }: { taskId: number; s: Shots }) {
  const views = shotViews(s.shots);
  const [page, setPage] = useState('');
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<{ src: string; alt: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [gone, setGone] = useState<string[]>([]);
  const view = views.find((v) => v.page === page) ?? views[0];
  if (!view) return null;
  const w = view.widths.includes(width) ? width : view.widths[0];
  const sides = (['before', 'after'] as const).map((side) => ({ side, shot: s.shots.find((x) => x.page === view.page && x.width === w && x.side === side) }));
  const url = (path: string) => `/api/tasks/${taskId}/proof/${encodeURIComponent(path.split('/').pop() ?? '')}`;
  return (
    <>
      {(views.length > 1 || view.widths.length > 1) && (
        <div className="flex flex-wrap gap-2 pb-2.5">
          {views.length > 1 && <Segmented label="Screen" options={views.map((v) => [v.page, v.label])} value={view.page} onChange={setPage} />}
          {view.widths.length > 1 && <Segmented label="Width" options={view.widths.map((x) => [x, x < 600 ? 'Phone' : 'Desktop'])} value={w} onChange={setWidth} />}
        </div>
      )}
      <p className="mono pb-2 text-[11.5px] text-dim">{view.page}</p>
      <div className={`grid gap-2.5 ${w < 600 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {sides.map(({ side, shot }) => (
          <figure key={side} className="min-w-0">
            <figcaption className="mb-1 text-xs text-dim">{side === 'before' ? 'Before' : 'After'}</figcaption>
            {shot && gone.includes(shot.path) ? (
              <p className="rounded-md border border-dashed border-line px-3 py-8 text-center text-xs text-dim">This picture is no longer on this computer.</p>
            ) : shot ? (
              <button
                type="button"
                aria-label={`See the ${side} picture full size`}
                onClick={() => {
                  setZoom({ src: url(shot.path), alt: `${side} ${view.page} at ${w}px` });
                  dialog.current?.showModal();
                }}
                className="block max-h-[620px] w-full cursor-zoom-in overflow-y-auto rounded-md border border-line bg-sunk focus-visible:outline-2 focus-visible:outline-main"
              >
                <img src={url(shot.path)} alt={`${side} ${view.page} at ${w}px`} loading="lazy" onError={() => setGone((g) => [...g, shot.path])} className="block w-full" />
              </button>
            ) : (
              <p className="rounded-md border border-dashed border-line px-3 py-8 text-center text-xs text-dim">{side === 'before' ? 'No “before”: this screen is new.' : 'No picture.'}</p>
            )}
          </figure>
        ))}
      </div>
      <dialog ref={dialog} onClick={() => dialog.current?.close()} className="m-auto max-h-[94vh] max-w-[94vw] overflow-auto rounded-lg bg-panel p-2 shadow-pop backdrop:bg-black/70">
        {zoom && <img src={zoom.src} alt={zoom.alt} className="block max-w-full cursor-zoom-out" />}
      </dialog>
    </>
  );
}
