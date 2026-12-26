'use client';

// Changed files: what happened to each, how big, and which ones set off a tripwire. Each file
// opens at its own place in the diff on GitHub; the diff itself is not shown here.

import { ArrowUpRight, Flag, FileMinus, FilePen, FilePlus, FileSymlink, type LucideIcon } from 'lucide-react';
import { fileDiffLink, lineTotals } from '../../lib/fileLink';

interface ChangedFile {
  path: string;
  additions: number;
  deletions: number;
  /** Added, removed, renamed or modified; absent when only the sizes are known. */
  status?: string;
  previousPath?: string;
}

const STATUS: Record<string, { icon: LucideIcon; cls: string; word: string }> = {
  added: { icon: FilePlus, cls: 'text-ok', word: 'Added' },
  removed: { icon: FileMinus, cls: 'text-bad', word: 'Removed' },
  renamed: { icon: FileSymlink, cls: 'text-masna', word: 'Renamed' },
  modified: { icon: FilePen, cls: 'text-faint', word: 'Changed' },
};
const n = (x: number) => x.toLocaleString('en-US');

export function FileList({ files, flagged, gh, empty = 'No file list was recorded for this decision.' }: { files: ChangedFile[]; flagged: Map<string, string>; gh: string | null; empty?: string }) {
  const { added, removed } = lineTotals(files);
  return (
    <section aria-labelledby="files-h" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="files-h" className="text-[13px] font-[550]">
          Changed files <span className="mono font-normal text-faint">{files.length}</span>
        </h2>
        {files.length > 0 && (
          <span className="font-mono text-xs">
            <span className="text-ok">+{n(added)}</span> <span className="text-bad">−{n(removed)}</span>
          </span>
        )}
        {flagged.size > 0 && (
          <span className="flex items-center gap-1 text-xs text-bad">
            <Flag aria-hidden className="size-3" />
            {flagged.size} set off a tripwire
          </span>
        )}
        {gh && files.length > 0 && (
          <a href={`${gh}/files`} target="_blank" rel="noreferrer" className="sf-tap ml-auto inline-flex items-center gap-1 text-xs text-masna underline-offset-2 hover:underline">
            See the diff on GitHub
            <ArrowUpRight aria-hidden className="size-3" />
          </a>
        )}
      </div>
      {files.length === 0 ? (
        <p className="rounded-[10px] border border-line px-4 py-3 text-[13px] text-dim">{empty}</p>
      ) : (
        <ul className="overflow-hidden rounded-[10px] border border-line bg-panel">
          {files.map((f) => {
            const st = STATUS[f.status ?? 'modified'] ?? STATUS.modified;
            const cut = f.path.lastIndexOf('/');
            const flag = flagged.get(f.path);
            const href = fileDiffLink(gh, f.path);
            const name = (
              <>
                {f.previousPath && <span className="text-dim">{f.previousPath} → </span>}
                <span className="text-dim">{cut >= 0 ? f.path.slice(0, cut + 1) : ''}</span>
                <span className="text-ink">{cut >= 0 ? f.path.slice(cut + 1) : f.path}</span>
              </>
            );
            return (
              <li key={f.path} className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3.5 py-2 first:border-t-0 ${flag ? 'bg-bad-bg' : ''}`}>
                <st.icon aria-label={st.word} className={`size-[15px] shrink-0 ${st.cls}`} strokeWidth={1.75} />
                {href ? (
                  <a href={href} target="_blank" rel="noreferrer" title="Open this file in the diff on GitHub" className="code min-w-0 flex-1 text-xs break-all underline-offset-2 hover:underline">
                    {name}
                  </a>
                ) : (
                  <span className="code min-w-0 flex-1 text-xs break-all">{name}</span>
                )}
                {flag && (
                  <span className="inline-flex h-5 items-center gap-1 rounded-sm bg-bad-bg px-[7px] text-xs font-medium text-bad">
                    <Flag aria-hidden className="size-3" />
                    {flag}
                  </span>
                )}
                <span className="shrink-0 text-right font-mono text-xs">
                  <span className="text-ok">+{n(f.additions)}</span> <span className="text-bad">−{n(f.deletions)}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
