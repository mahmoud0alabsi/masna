'use client';

// The Changes tab: the diff inside the page, so the person does not leave for GitHub to read
// code. On the left the files in their three groups (to read, covered by tests, mechanical); on
// the right the open file's diff, with the reviewers' notes under the lines they are about and a
// "Viewed" tick that is remembered for this commit. Only the open file is drawn, so a change with
// hundreds of files costs no more than its largest one.

import { ArrowUpRight, Check } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { DiffFile, DiffLine, DiffView, ReadGroup } from '@api/types.ts';
import { diffErrorText, diffRows, fileOrder, fileTree, gapText, missingText, noteWhere, pickFile, readViewed, setViewed, splitPath, stepFile, viewedCount, viewedKey } from '../../lib/diff';
import { fileDiffLink } from '../../lib/fileLink';
import type { FindingRow } from '../../lib/findings';
import { State } from '../State';
import { Select } from '../ui/select';
import { DiffNote } from './DiffNote';
import { GroupSwatch } from './ReadBar';

const n = (x: number) => x.toLocaleString('en-US');
const LINE_BG: Record<DiffLine['kind'], string> = { add: 'bg-ok-bg', del: 'bg-bad-bg', ctx: 'text-dim' };
const MARK: Record<DiffLine['kind'], string> = { add: '+', del: '−', ctx: ' ' };
const STATUS_WORD: Record<DiffFile['status'], string | null> = { added: 'New file', removed: 'Removed', renamed: 'Renamed', modified: null };

function GitHubLink({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="sf-tap inline-flex items-center gap-1 text-masna underline underline-offset-2">
      See the diff on GitHub
      <ArrowUpRight aria-hidden className="size-3.5" />
    </a>
  );
}

/** One file's lines. The numbers and marks cannot be selected, so copying takes the code alone. */
function Lines({ file, findings, actions }: { file: DiffFile; findings: FindingRow[]; actions?: (f: FindingRow) => ReactNode }) {
  const { rows, top } = useMemo(() => diffRows(file, findings), [file, findings]);
  const widest = file.hunks.reduce((m, h) => Math.max(m, h.oldStart + h.oldLines, h.newStart + h.newLines), 1);
  const num = { width: `${String(widest).length + 1}ch` };
  // A new file has no old numbers and a removed one no new numbers: that column is left out.
  const lines = file.hunks.flatMap((h) => h.lines);
  const showOld = lines.some((l) => l.old !== null);
  const showNew = lines.some((l) => l.new !== null);
  return (
    <>
      {top.map((f, i) => (
        <DiffNote key={`top-${i}`} finding={f} actions={actions} where={noteWhere(f)} className="mx-4 my-2" />
      ))}
      {rows.length > 0 && (
        // Long lines scroll sideways inside this box; the notes stay as wide as the box itself.
        <div role="group" aria-label={`Diff of ${file.path}`} tabIndex={0} className="@container overflow-x-auto font-mono text-[12.5px] leading-[1.7] focus-visible:-outline-offset-2">
          <div className="w-max min-w-full">
            {rows.map((r, i) =>
              r.kind === 'gap' ? (
                <div key={i} className="border-y border-line bg-sunk/60 text-[11.5px] text-faint first:border-t-0">
                  <span className="sticky left-0 inline-block px-4 py-0.5 whitespace-pre">
                    {gapText(r.lines)}
                    {r.section ? `  ${r.section}` : ''}
                  </span>
                </div>
              ) : (
                <div key={i}>
                  <div className={`px-4 whitespace-pre ${LINE_BG[r.line.kind]}`}>
                    {showOld && (
                      <span aria-hidden className="inline-block text-right text-faint select-none" style={num}>
                        {r.line.old ?? ''}
                      </span>
                    )}
                    {showNew && (
                      <span aria-hidden className="inline-block text-right text-faint select-none" style={num}>
                        {r.line.new ?? ''}
                      </span>
                    )}
                    <span className={`inline-block w-[3ch] text-center select-none ${r.line.kind === 'add' ? 'text-ok' : r.line.kind === 'del' ? 'text-bad' : ''}`}>
                      <span aria-hidden>{MARK[r.line.kind]}</span>
                      <span className="sr-only">{r.line.kind === 'add' ? 'Added: ' : r.line.kind === 'del' ? 'Removed: ' : ''}</span>
                    </span>
                    <span className={r.line.kind === 'ctx' ? undefined : 'text-ink'}>{r.line.text}</span>
                    {r.line.noNewline && <span className="ml-3 font-sans text-[11.5px] text-faint select-none">no line break at the end of the file</span>}
                  </div>
                  {r.notes.map((f, k) => (
                    <div key={k} className="sticky left-0 w-[100cqw] py-2 pr-4 pl-4 sm:pl-[58px]">
                      <DiffNote finding={f} actions={actions} />
                    </div>
                  ))}
                </div>
              ),
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function ChangesView({ diff, error, findings, selected, onSelect, gh, noteActions }: {
  /** The pull request's diff; null while it loads. */
  diff: DiffView | null;
  /** Why the diff could not be loaded at all. */
  error: string | null;
  /** The findings worth a look, for the notes under their lines. */
  findings: FindingRow[];
  /** The path of the open file; the first file to read when it names none. */
  selected: string;
  onSelect: (path: string) => void;
  /** The pull request on GitHub. */
  gh: string | null;
  /** Buttons under each reviewer note. */
  noteActions?: (f: FindingRow) => ReactNode;
}) {
  const [open, setOpen] = useState<ReadonlySet<ReadGroup>>(new Set());
  const [viewed, setViewedList] = useState<string[]>([]);
  const key = diff ? viewedKey(diff.project, diff.pr, diff.headSha) : null;
  useEffect(() => {
    if (!key) return;
    try {
      setViewedList(readViewed(localStorage.getItem(key)));
    } catch {
      setViewedList([]);
    }
  }, [key]);
  const tick = useCallback(
    (path: string, on: boolean) => {
      setViewedList((list) => {
        const next = setViewed(list, path, on);
        try {
          if (key) localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // No storage (private window): the ticks last until the page is left.
        }
        return next;
      });
    },
    [key],
  );
  const top = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const pick = (path: string) => {
    onSelect(path);
    // A file picked while deep in another starts at its own top.
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'nearest' }));
  };

  if (!diff) return error ? <div className="p-4 xl:px-[26px]"><State kind="error" text={error}>{gh && <p className="mt-2"><GitHubLink href={`${gh}/files`} /></p>}</State></div> : <State kind="loading" text="Loading the diff…" layout="diff" />;
  const problem = diffErrorText(diff.error);
  if (diff.files.length === 0) {
    return (
      <div className="p-4 xl:px-[26px]">
        <State kind="empty" text={problem ?? 'The gate has not read this pull request’s files yet.'}>
          {gh && (
            <p className="mt-2">
              <GitHubLink href={`${gh}/files`} />
            </p>
          )}
        </State>
      </div>
    );
  }

  const groups = fileTree(diff, { selected, open });
  const order = fileOrder(diff);
  const file = pickFile(diff, selected)!;
  const note = missingText(file);
  const seen = viewed.includes(file.path);
  const status = STATUS_WORD[file.status];
  const seenCount = viewedCount(diff.files, viewed);

  // Up and down move between files while the list has the focus. J and K are the Inbox's, which lists tasks beside this page.
  const onTreeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step || e.metaKey || e.ctrlKey || e.altKey) return;
    const next = stepFile(order, file.path, step);
    if (!next) return;
    e.preventDefault();
    if (next.group !== 'read') setOpen((s) => new Set(s).add(next.group));
    pick(next.path);
    requestAnimationFrame(() => tree.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus());
  };

  return (
    <div className="grid min-w-0 md:grid-cols-[210px_minmax(0,1fr)]">
      {/* A phone has no room for the list beside the diff: the files are one menu above it. */}
      <div className="border-b border-line px-4 py-2.5 md:hidden">
        <label htmlFor="diff-file" className="sr-only">
          File
        </label>
        <Select
          id="diff-file"
          size="compact"
          className="w-full bg-sunk font-mono text-xs"
          value={file.path}
          onChange={pick}
          options={fileTree(diff, { open: new Set<ReadGroup>(['covered', 'mechanical']) }).flatMap((g) =>
            g.files.map((f) => ({ value: f.path, label: `${viewed.includes(f.path) ? '✓ ' : ''}${f.path}${f.findings ? ` (${f.findings})` : ''}`, group: `${g.title} ${g.count}` })),
          )}
        />
      </div>
      <nav ref={tree} aria-label="Changed files" onKeyDown={onTreeKey} className="hidden flex-col gap-[3px] self-start px-2 pt-0.5 pb-3 md:sticky md:top-0 md:flex md:max-h-[calc(100dvh-9rem)] md:overflow-y-auto">
        {groups.map((g) => (
          <div key={g.group} role="group" aria-labelledby={`tree-${g.group}`} className="flex flex-col gap-[3px]">
            <h3 id={`tree-${g.group}`} className="px-2 pt-2.5 pb-px text-[11.5px] font-medium text-faint">
              {g.title} <span className="font-normal">{g.count}</span>
            </h3>
            {g.rows.map((r) => {
              // Each level steps in by the width of a folder's chevron.
              const indent = { paddingLeft: `${8 + r.depth * 10}px` };
              if (r.kind === 'dir') {
                return (
                  <div key={r.path} title={r.path} style={indent} className="flex h-5 shrink-0 items-center pr-2 font-mono text-xs text-faint">
                    <span className="min-w-0 truncate">{r.name}/</span>
                  </div>
                );
              }
              const f = r.file;
              const on = f.path === file.path;
              const done = viewed.includes(f.path);
              return (
                <button
                  key={f.path}
                  type="button"
                  aria-current={on ? 'true' : undefined}
                  title={`${f.path}\n${f.reason}`}
                  onClick={() => pick(f.path)}
                  style={indent}
                  className={`flex h-6 shrink-0 items-center gap-2 rounded-md bg-sunk pr-2 text-left font-mono text-xs hover:ring-1 hover:ring-line-2 hover:ring-inset focus-visible:-outline-offset-2 ${on ? 'text-ink ring-1 ring-line-2 ring-inset' : done ? 'text-faint' : 'text-ink/85'}`}
                >
                  <GroupSwatch group={f.group} className={done && !on ? 'opacity-50' : ''} />
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  {done && (
                    <>
                      <Check aria-hidden className="size-3 shrink-0 text-faint" />
                      <span className="sr-only">Viewed</span>
                    </>
                  )}
                  {f.findings > 0 && (
                    <span className="rounded-full bg-you px-[5px] font-sans text-[10.5px] leading-[15px] font-semibold text-on-main">
                      {f.findings}
                      <span className="sr-only"> {f.findings === 1 ? 'finding' : 'findings'}</span>
                    </span>
                  )}
                </button>
              );
            })}
            {g.more > 0 && (
              <button type="button" onClick={() => setOpen((s) => new Set(s).add(g.group))} className="flex h-6 shrink-0 items-center rounded-md bg-sunk pr-2 pl-[25px] text-left text-xs text-faint hover:text-ink focus-visible:-outline-offset-2">
                {g.more} more
              </button>
            )}
          </div>
        ))}
        {seenCount && <p className="px-2 pt-2 text-[11.5px] text-faint">{seenCount}</p>}
      </nav>
      <section aria-label={`Changes in ${file.path}`} className="min-w-0 border-line md:min-h-[320px] md:border-l">
        <div ref={top} />
        <header className="@container sticky top-14 z-[1] flex md:top-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-panel px-4 py-[9px] text-[12.5px]">
          <h3 className="min-w-0 font-mono font-normal break-all">
            {file.previousPath && <span className="text-dim">{file.previousPath} → </span>}
            {file.path}
          </h3>
          <span className="shrink-0 font-mono">
            <span className="text-ok">+{n(file.additions)}</span> <span className="text-bad">−{n(file.deletions)}</span>
          </span>
          {status && <span className="shrink-0 text-dim">{status}</span>}
          <span className="hidden min-w-0 flex-1 truncate text-faint @[720px]:block" title={file.reason}>
            {file.reason}
          </span>
          <label className="sf-tap ml-auto inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-dim">
            <input type="checkbox" checked={seen} onChange={(e) => tick(file.path, e.target.checked)} className="size-3.5 accent-(--main)" />
            Viewed
          </label>
        </header>
        {problem ? (
          <div className="px-4 py-6 text-[13px]">
            <p role="alert" className="text-ink">
              {problem}
            </p>
            <p className="mt-1 text-dim">The files and what to read of them are from Masna’s own record of this pull request.</p>
            {gh && (
              <p className="mt-2.5">
                <GitHubLink href={fileDiffLink(gh, file.path) ?? `${gh}/files`} />
              </p>
            )}
            {/* The reviewers' notes on this file still show, without the lines they are about. */}
            <div className="-mx-4 mt-3">
              <Lines file={file} findings={findings} actions={noteActions} />
            </div>
          </div>
        ) : (
          <div className={seen ? 'opacity-60' : undefined}>
            <Lines file={file} findings={findings} actions={noteActions} />
            {note && (
              <p className="px-4 py-4 text-[13px] text-dim">
                {note}{' '}
                {gh && (file.missing || file.cut) ? <GitHubLink href={fileDiffLink(gh, file.path) ?? `${gh}/files`} /> : null}
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
