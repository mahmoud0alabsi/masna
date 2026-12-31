'use client';

// The Changes tab: the diff inside the page, so the person does not leave for GitHub to read
// code. On the left the files in their three groups (to read, covered by tests, mechanical); on
// the right the open file's diff, with the reviewers' notes under the lines they are about and a
// "Viewed" tick that is remembered for this commit. Only the open file is drawn, so a change with
// hundreds of files costs no more than its largest one.

import { ArrowUpRight, Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { DiffFile, DiffLine, DiffView, ReadGroup } from '@api/types.ts';
import { diffErrorText, diffRows, fileLinesUrl, fileOrder, fileTree, fillGaps, filterDiff, gapText, missingText, nextUnviewed, noteWhere, openRows, pickFile, readViewed, setViewed, stepFile, TAIL, tailLines, viewedCount, viewedKey, riskGroup, type GroupBy, type RiskGroup } from '../../lib/diff';
import { getJson } from '../../lib/api';
import { fileDiffLink } from '../../lib/fileLink';
import type { FindingRow } from '../../lib/findings';
import { State } from '../State';
import { Seg } from '../Seg';
import { RiskBadge } from './RiskBadge';
import { Select } from '../ui/select';
import { DiffNote } from './DiffNote';
import { GroupSwatch } from './ReadBar';
import { readStored, store } from '../../lib/stored';

const n = (x: number) => x.toLocaleString('en-US');
const clampTree = (w: number) => Math.min(520, Math.max(180, Math.round(w)));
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

/**
 * One file's lines. The numbers and marks cannot be selected, so copying takes the code alone.
 * With `from` (where the whole file can be read), the unchanged lines can be opened.
 */
function Lines({ file: given, findings, actions, from }: { file: DiffFile; findings: FindingRow[]; actions?: (f: FindingRow) => ReactNode; from?: string }) {
  const [whole, setWhole] = useState<string[] | null>(null);
  const [openGaps, setOpenGaps] = useState<ReadonlySet<number>>(new Set());
  const [lost, setLost] = useState(false);
  const file = useMemo(() => (whole ? { ...given, hunks: fillGaps(given.hunks, whole, openGaps) } : given), [given, whole, openGaps]);
  const expandable = Boolean(from) && !lost && given.status !== 'removed' && given.status !== 'added' && !given.missing && !given.cut;
  const show = async (gap: number) => {
    if (!whole) {
      const got = await getJson<{ lines: string[] } | null>(from!).catch(() => null);
      if (!got) return setLost(true);
      setWhole(got.lines);
    }
    setOpenGaps((s) => new Set(s).add(gap));
  };
  const tail = !openGaps.has(TAIL) && (!whole || tailLines(file.hunks, whole.length) > 0);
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
                    {expandable && r.lines > 0 ? (
                      <button type="button" onClick={() => void show(r.before)} className="sf-tap font-sans text-masna underline underline-offset-2">
                        Show {gapText(r.lines)}
                      </button>
                    ) : (
                      gapText(r.lines)
                    )}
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
            {expandable && tail && (
              <div className="border-t border-line bg-sunk/60 text-[11.5px]">
                <button type="button" onClick={() => void show(TAIL)} className="sf-tap sticky left-0 px-4 py-0.5 text-masna underline underline-offset-2">
                  Show the rest of the file
                </button>
              </div>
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
  const [open, setOpen] = useState<ReadonlySet<ReadGroup | RiskGroup>>(new Set());
  const [by, setBy] = useState<GroupBy>('read');
  const [high, setHigh] = useState(false);
  useEffect(() => {
    if (readStored('sf:difftree-by') === 'risk') setBy('risk');
  }, []);
  const [viewed, setViewedList] = useState<string[]>([]);
  // Before the pull request, the ticks belong to this task's copy of the change.
  const key = diff ? viewedKey(diff.project, diff.pr, diff.pr ? diff.headSha : `${diff.taskId}@${diff.unpushed}`) : null;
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
  const [query, setQuery] = useState('');
  const [flagged, setFlagged] = useState(false);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [width, setWidth] = useState(240);
  useEffect(() => {
    const saved = Number(readStored('sf:difftree'));
    if (saved) setWidth(clampTree(saved));
  }, []);
  // The list is dragged wider or narrower by its right edge.
  const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const from = e.clientX - width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let w = width;
    el.onpointermove = (m) => setWidth((w = clampTree(m.clientX - from)));
    el.onpointerup = () => {
      el.onpointermove = null;
      el.onpointerup = null;
      store('sf:difftree', String(w));
    };
  };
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

  const rated = diff.files.some((f) => f.risk);
  const grouping: GroupBy = rated ? by : 'read';
  const everything = new Set<ReadGroup | RiskGroup>(['covered', 'mechanical', 'low']);
  const narrowed = filterDiff(diff, query, flagged, high);
  const filtering = narrowed !== diff;
  // What is searched for is all shown: no folded groups or folders then.
  const groups = fileTree(narrowed, { selected, open: filtering ? everything : open, by: grouping });
  const order = fileOrder(narrowed, grouping);
  const file = pickFile(diff, selected, grouping)!;
  const note = missingText(file);
  const seen = viewed.includes(file.path);
  const status = STATUS_WORD[file.status];
  const seenCount = viewedCount(diff.files, viewed);
  const next = nextUnviewed(fileOrder(diff, grouping), file.path, viewed);
  const anyFlagged = diff.files.some((f) => f.findings > 0);
  const toggle = (key: string) =>
    setClosed((s) => {
      const out = new Set(s);
      if (!out.delete(key)) out.add(key);
      return out;
    });
  const jump = (to: DiffFile) => {
    setOpen((s) => new Set(s).add(grouping === 'risk' ? riskGroup(to) : to.group));
    pick(to.path);
  };

  // Up and down move between files while the list has the focus. J and K are the Inbox's, which lists tasks beside this page.
  const onTreeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step || e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const to = stepFile(order, file.path, step);
    if (!to) return;
    e.preventDefault();
    jump(to);
    requestAnimationFrame(() => tree.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus());
  };

  return (
    <div className="min-w-0">
      {diff.unpushed && (
        <p className="border-b border-line bg-sunk/60 px-4 py-1.5 text-[12px] text-dim">
          Not pushed yet. This is the change as it was when it last went to review; the pull request will show it on GitHub.
        </p>
      )}
    <div className="grid min-w-0 md:grid-cols-[var(--tree)_minmax(0,1fr)]" style={{ '--tree': `${width}px` } as CSSProperties}>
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
          options={fileTree(diff, { open: everything, by: grouping }).flatMap((g) =>
            g.files.map((f) => ({ value: f.path, label: `${viewed.includes(f.path) ? '✓ ' : ''}${f.risk?.noRule ? '[No rule] ' : f.risk?.level === 'high' ? '[High] ' : ''}${f.path}${f.findings ? ` (${f.findings})` : ''}`, group: `${g.title} ${g.count}` })),
          )}
        />
      </div>
      <nav ref={tree} aria-label="Changed files" onKeyDown={onTreeKey} className="hidden flex-col gap-[3px] self-start px-2 pt-0.5 pb-3 md:sticky md:top-0 md:flex md:max-h-[calc(100dvh-9rem)] md:overflow-y-auto">
        <div className="flex shrink-0 flex-col gap-1.5 pt-2">
          {rated && (
            <Seg<GroupBy>
              label="Group the files"
              value={by}
              onChange={(v) => {
                setBy(v);
                store('sf:difftree-by', v);
              }}
              options={[{ value: 'read', label: 'By reading' }, { value: 'risk', label: 'By risk' }]}
            />
          )}
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter files"
            aria-label="Filter files"
            className="h-7 w-full rounded-md border border-line bg-sunk px-2 text-xs"
          />
          {diff.files.some((f) => f.risk?.level === 'high') && (
            <label className="sf-tap inline-flex cursor-pointer items-center gap-1.5 px-1 text-[11.5px] text-dim">
              <input type="checkbox" checked={high} onChange={(e) => setHigh(e.target.checked)} className="size-3 accent-(--main)" />
              Only high risk
            </label>
          )}
          {anyFlagged && (
            <label className="sf-tap inline-flex cursor-pointer items-center gap-1.5 px-1 text-[11.5px] text-dim">
              <input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} className="size-3 accent-(--main)" />
              Only files with findings
            </label>
          )}
        </div>
        {filtering && !groups.length && <p className="px-2 pt-2 text-[11.5px] text-faint">No file matches.</p>}
        {groups.map((g) => (
          <div key={g.group} role="group" aria-labelledby={`tree-${g.group}`} className="flex flex-col gap-[3px]">
            <h3 id={`tree-${g.group}`} className="px-2 pt-2.5 pb-px text-[11.5px] font-medium text-faint">
              {g.title} <span className="font-normal">{g.count}</span>
            </h3>
            {openRows(g.rows, (dir) => !filtering && closed.has(`${g.group}:${dir}`)).map((r) => {
              // Each level steps in by the width of a folder's chevron.
              const indent = { paddingLeft: `${8 + r.depth * 10}px` };
              if (r.kind === 'dir') {
                const shut = !filtering && closed.has(`${g.group}:${r.path}`);
                const Chevron = shut ? ChevronRight : ChevronDown;
                return (
                  <button
                    key={r.path}
                    type="button"
                    aria-expanded={!shut}
                    title={r.path}
                    style={indent}
                    onClick={() => toggle(`${g.group}:${r.path}`)}
                    className="flex h-5 shrink-0 items-center gap-1 pr-2 text-left font-mono text-xs text-faint hover:text-ink focus-visible:-outline-offset-2"
                  >
                    <Chevron aria-hidden className="-ml-1 size-3 shrink-0" />
                    <span className="min-w-0 truncate">{r.name}/</span>
                  </button>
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
                  {/* By risk the group already says the level. */}
                  {grouping === 'read' && <RiskBadge risk={f.risk} />}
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
      <section aria-label={`Changes in ${file.path}`} className="relative min-w-0 border-line md:min-h-[320px] md:border-l">
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Width of the file list"
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={drag}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' ? 20 : e.key === 'ArrowLeft' ? -20 : 0;
            if (!step) return;
            e.preventDefault();
            const w = clampTree(width + step);
            setWidth(w);
            store('sf:difftree', String(w));
          }}
          className="absolute inset-y-0 -left-1 z-[2] hidden w-2 cursor-col-resize hover:bg-masna/30 md:block"
        />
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
          {file.risk && (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-dim">
              <RiskBadge risk={file.risk} low />
              {file.risk.why}
            </span>
          )}
          <span className="hidden min-w-0 flex-1 truncate text-faint @[720px]:block" title={file.reason}>
            {file.reason}
          </span>
          {next && (
            <button type="button" onClick={() => jump(next)} className="sf-tap ml-auto shrink-0 text-masna underline underline-offset-2">
              Next unviewed
            </button>
          )}
          <label className={`sf-tap ${next ? '' : 'ml-auto'} inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-dim`}>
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
            <Lines key={`${file.path}@${diff.headSha ?? diff.unpushed ?? ''}`} file={file} findings={findings} actions={noteActions} from={fileLinesUrl(diff, file.path)} />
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
    </div>
  );
}
