'use client';

// "What to read", on the Review tab: how the change splits into lines to read, lines covered by
// tests that failed before, and mechanical lines; then the files to read, each with its reason.
// A file opens in the Changes tab. The split is the engine's (src/api/reading.ts). When there is
// no split to draw (the diff is still loading, or could not be loaded), one quiet line says so
// under the same heading, so the tab keeps its shape.

import { Skeleton } from '../Skeleton';
import { File } from 'lucide-react';
import type { DiffView } from '@api/types.ts';
import { barParts, fileOrder, lineCounts, readCount, readLegend, splitPath } from '../../lib/diff';
import { GroupSwatch, ReadBar } from '../diff/ReadBar';

/** How many files to read are listed before the rest folds into the link to the Changes tab. */
const LISTED = 8;

/** The same heading with one quiet line, when there is no split to draw. */
export function WhatToReadNote({ text, loading, gh }: { text: string; loading?: boolean; /** The pull request on GitHub, where the diff can still be read. */ gh?: string | null }) {
  return (
    <section aria-labelledby="read-h">
      <h3 id="read-h" className="mb-2 text-[13px] font-[550]">
        What to read
      </h3>
      {loading && (
        <div className="border-t border-line py-[11px]">
          <Skeleton layout="lines" rows={1} label={text} />
        </div>
      )}
      <p hidden={loading} className="border-t border-line py-[11px] text-[13px] text-dim">
        {text}
        {!loading && gh && (
          <>
            {' '}
            <a href={`${gh}/files`} target="_blank" rel="noreferrer" className="text-masna underline underline-offset-2">
              See the diff on GitHub
            </a>
          </>
        )}
      </p>
    </section>
  );
}

export function WhatToRead({ diff, onOpen }: { diff: DiffView; /** Opens a file in the Changes tab, or the tab itself when no file is named. */ onOpen: (path?: string) => void }) {
  const { split } = diff;
  if (split.total.files === 0) return null;
  const toRead = fileOrder(diff).filter((f) => f.group === 'read');
  const listed = toRead.slice(0, LISTED);
  const rest = split.total.files - listed.length;
  const skim = split.total.files - toRead.length;
  return (
    <section aria-labelledby="read-h">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="read-h" className="text-[13px] font-[550]">
          What to read
        </h3>
        <span className="text-xs text-dim">{readCount({ lines: split.read.lines, total: split.total.lines })}</span>
      </div>
      <ReadBar parts={barParts({ lines: split.read.lines, covered: split.covered.lines, total: split.total.lines })} className="mt-0.5 mb-2.5" />
      <ul className="mb-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-dim">
        {readLegend(split).map((l) => (
          <li key={l.group} className="inline-flex items-center gap-1.5">
            <GroupSwatch group={l.group} />
            {l.text}
          </li>
        ))}
      </ul>
      {listed.length > 0 ? (
        <ul className="overflow-hidden rounded-[10px] bg-panel ring-1 ring-line ring-inset">
          {listed.map((f, i) => {
            const [dir, name] = splitPath(f.path);
            const c = lineCounts(f);
            return (
              <li key={f.path} className={i ? 'border-t border-line' : undefined}>
                <button type="button" onClick={() => onOpen(f.path)} className="flex w-full flex-wrap items-center gap-x-2.5 gap-y-0.5 px-3 py-[9px] text-left text-[13px] hover:bg-sunk focus-visible:-outline-offset-2">
                  <File aria-hidden className="size-4 shrink-0 text-faint" strokeWidth={1.75} />
                  <span className="min-w-0 font-mono text-[12.5px] break-all text-dim">
                    {dir}
                    <b className="font-medium text-ink">{name}</b>
                  </span>
                  <span className="min-w-0 flex-1 basis-40 text-dim">{f.reason}</span>
                  <span className="ml-auto shrink-0 font-mono text-[12.5px] text-dim">
                    {c.added}
                    {c.added && c.removed ? ' ' : ''}
                    {c.removed}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="border-t border-line py-[11px] text-[13px] text-dim">Nothing in this change needs a line-by-line read.</p>
      )}
      {rest > 0 && (
        <button type="button" onClick={() => onOpen()} className="sf-tap mt-2 text-[13px] text-dim underline underline-offset-2 hover:text-ink">
          {toRead.length > listed.length
            ? `${rest} more file${rest === 1 ? '' : 's'}, ${toRead.length - listed.length} of them to read`
            : `${skim} more file${skim === 1 ? '' : 's'} you can skim or skip`}
        </button>
      )}
    </section>
  );
}
