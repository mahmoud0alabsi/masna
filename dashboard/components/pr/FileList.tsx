'use client';

// Changed files: what happened to each, how big, and which ones set off a tripwire.

import { Flag, FileMinus, FilePen, FilePlus, FileSymlink, type LucideIcon } from 'lucide-react';
import type { PrDetail } from '@api/types.ts';

type ChangedFile = PrDetail['files'][number];

const STATUS: Record<string, { icon: LucideIcon; cls: string; word: string }> = {
  added: { icon: FilePlus, cls: 'text-st-done', word: 'Added' },
  removed: { icon: FileMinus, cls: 'text-st-stuck', word: 'Removed' },
  renamed: { icon: FileSymlink, cls: 'text-st-working', word: 'Renamed' },
  modified: { icon: FilePen, cls: 'text-dim', word: 'Changed' },
};

/** Five blocks like GitHub's: green for added lines, red for removed, grey for the rest. */
function Bar({ add, del }: { add: number; del: number }) {
  const total = add + del;
  const g = total ? Math.round((add / total) * 5) : 0;
  const r = total ? Math.min(5 - g, Math.round((del / total) * 5)) : 0;
  return (
    <span aria-hidden className="flex gap-px">
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={`size-2 rounded-[2px] ${i < g ? 'bg-st-done' : i < g + r ? 'bg-st-stuck' : 'bg-line'}`} />
      ))}
    </span>
  );
}

export function FileList({ files, flagged, gh }: { files: ChangedFile[]; flagged: Map<string, string>; gh: string | null }) {
  const add = files.reduce((n, f) => n + f.additions, 0);
  const del = files.reduce((n, f) => n + f.deletions, 0);
  return (
    <section aria-labelledby="files-h" className="flex flex-col rounded-xl border border-line bg-panel">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line px-5 py-3">
        <h2 id="files-h" className="text-sm font-semibold">
          Changed files <span className="mono text-dim">{files.length}</span>
        </h2>
        {files.length > 0 && (
          <span className="mono text-xs">
            <span className="text-st-done">+{add}</span> <span className="text-st-stuck">−{del}</span>
          </span>
        )}
        {flagged.size > 0 && (
          <span className="flex items-center gap-1 text-xs text-st-stuck">
            <Flag aria-hidden className="size-3" />
            {flagged.size} set off a tripwire
          </span>
        )}
        {gh && files.length > 0 && (
          <a href={`${gh}/files`} target="_blank" rel="noreferrer" className="ml-auto text-xs text-dim underline underline-offset-2 hover:text-ink">
            See the diff on GitHub
          </a>
        )}
      </div>
      {files.length === 0 ? (
        <p className="px-5 py-4 text-sm text-dim">No file list was recorded for this decision.</p>
      ) : (
        <ul className="flex flex-col">
          {files.map((f) => {
            const st = STATUS[f.status] ?? STATUS.modified;
            const cut = f.path.lastIndexOf('/');
            const flag = flagged.get(f.path);
            return (
              <li key={f.path} className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-5 py-2 first:border-t-0 ${flag ? 'bg-st-stuck/5' : ''}`}>
                <st.icon aria-label={st.word} className={`size-4 shrink-0 ${st.cls}`} />
                <span className="code min-w-0 flex-1 text-xs break-all">
                  {f.previousPath && <span className="text-dim">{f.previousPath} → </span>}
                  <span className="text-dim">{cut >= 0 ? f.path.slice(0, cut + 1) : ''}</span>
                  <span className="text-ink">{cut >= 0 ? f.path.slice(cut + 1) : f.path}</span>
                </span>
                {flag && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-st-stuck/40 bg-st-stuck/10 px-1.5 py-px text-xs font-medium text-st-stuck">
                    <Flag aria-hidden className="size-3" />
                    {flag}
                  </span>
                )}
                <span className="mono w-16 text-right text-xs">
                  <span className="text-st-done">+{f.additions}</span> <span className="text-st-stuck">−{f.deletions}</span>
                </span>
                <Bar add={f.additions} del={f.deletions} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
