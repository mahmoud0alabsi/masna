'use client';

// One agent run, as it happens or afterwards: what it was asked, what it said, what it did.
// Everything shown here is the agent's own output, so it is only ever plain text.

import { Skeleton } from '../Skeleton';
import { Markdown } from '../Markdown';
import {
  ArrowLeft, Check, ChevronDown, ChevronRight, Circle, FileText, Lightbulb, LoaderCircle, Maximize2, MessageSquare, Minimize2, Pencil,
  Search, SquareTerminal, Wrench, X, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { RunTool, TaskDetail } from '@api/types.ts';
import { CHIP_BASE } from '../../lib/chip';
import { durationText, usd } from '../../lib/format';
import { timer } from '../../lib/timeline';
import { doing, panelControls, TOOL_WORDS, type FoldedRun, type ToolRow, type WatchRow } from '../../lib/watch';
import { useNow } from '../useNow';
import { useRunFeed } from './useRunFeed';

const AGENTS: Record<string, string> = { 'claude-code': 'Claude Code', claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
const ROLES: Record<string, string> = { plan: 'Plan', build: 'Build', review: 'Review', challenge: 'Challenge', fix: 'Fix' };
export const isAgentRun = (r: { runner: string }) => r.runner in AGENTS;
const ICON: Record<RunTool, LucideIcon> = { read: FileText, edit: Pencil, write: Pencil, run: SquareTerminal, search: Search, other: Wrench };
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-main';

function usePref(key: string, initial: string): [string, (v: string) => void] {
  const [v, setV] = useState(initial);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved) setV(saved);
    } catch {
      /* private mode */
    }
  }, [key]);
  return [v, (x) => {
    setV(x);
    try {
      localStorage.setItem(key, x);
    } catch {
      /* private mode */
    }
  }];
}

function Switch({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={onToggle} className={`sf-tap inline-flex items-center gap-1.5 rounded text-xs text-dim hover:text-ink ${FOCUS}`}>
      {label}
      <span aria-hidden className={`relative h-[15px] w-[26px] rounded-full ${on ? 'bg-masna' : 'bg-faint'}`}>
        <span className={`absolute top-0.5 size-[11px] rounded-full bg-white ${on ? 'right-0.5' : 'left-0.5'}`} />
      </span>
    </button>
  );
}

const Counts = ({ added, removed }: { added?: number; removed?: number }) => (
  <span className="mono whitespace-nowrap">
    {added ? <b className="text-ok">+{added}</b> : null} {removed ? <b className="text-bad">−{removed}</b> : null}
  </span>
);

const PRE = 'mt-1 max-h-72 overflow-auto rounded-md border border-line bg-sunk px-2.5 py-2 font-mono text-[11.5px] leading-[1.6]';

// Markdown a size down, for what is folded away under a row.
const SMALL = '[&_.text-sm]:text-[13px]';

function Diff({ text }: { text: string }) {
  return (
    <pre className={PRE}>
      {text.split('\n').map((l, i) => (
        <span key={i} className={`block whitespace-pre ${l.startsWith('+') ? 'bg-ok-bg' : l.startsWith('-') ? 'bg-bad-bg' : ''}`}>
          {l || ' '}
        </span>
      ))}
    </pre>
  );
}

/** A row that opens: its head is a button when there is something under it. */
function Fold({ icon: Icon, spin, verb, tone, target, mono, meta, open, onToggle, children }: {
  icon: LucideIcon; spin?: boolean; verb: string; tone?: string; target: string; mono?: boolean; meta?: React.ReactNode;
  open: boolean; onToggle: () => void; children?: React.ReactNode;
}) {
  const Chevron = open ? ChevronDown : ChevronRight;
  const head = (
    <>
      {children ? <Chevron aria-hidden className="size-3.5 shrink-0 text-dim" /> : <span className="w-3.5 shrink-0" />}
      <Icon aria-hidden className={`size-3.5 shrink-0 ${tone ?? 'text-dim'} ${spin ? 'motion-safe:animate-spin' : ''}`} />
      <span className={`shrink-0 font-semibold ${tone ?? ''}`}>{verb}</span>
      <span className={`min-w-0 flex-1 truncate text-left ${mono ? 'mono text-xs' : ''}`}>{target}</span>
      {meta && <span className="shrink-0 text-xs text-dim">{meta}</span>}
    </>
  );
  const cls = 'flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-[13px]';
  return (
    <div>
      {children ? (
        <button type="button" aria-expanded={open} onClick={onToggle} className={`${cls} hover:bg-sunk ${FOCUS}`}>{head}</button>
      ) : (
        <div className={cls}>{head}</div>
      )}
      {open && children && <div className="mb-2 ml-11">{children}</div>}
    </div>
  );
}

function Tool({ r, open, onToggle, now }: { r: ToolRow; open: boolean; onToggle: () => void; now: number }) {
  const running = r.state === 'running';
  const out = r.tool === 'run' || r.tool === 'other' || r.state === 'failed' ? r.output : undefined;
  const meta = running ? (
    <span className="mono text-masna">running · {timer(now - Date.parse(r.at))}</span>
  ) : r.state === 'failed' ? (
    <span className="text-bad">failed</span>
  ) : r.tool === 'edit' || r.tool === 'write' ? (
    <Counts added={r.added} removed={r.removed} />
  ) : r.tool === 'read' || r.tool === 'search' ? (
    r.lines !== undefined && `${r.lines} line${r.lines === 1 ? '' : 's'}`
  ) : (
    r.endedAt && durationText(Date.parse(r.endedAt) - Date.parse(r.at))
  );
  // A long or many-line command is read in full below its row.
  const long = r.tool === 'run' && (r.target.includes('\n') || r.target.length > 60);
  const body = r.diff || out || long;
  return (
    <Fold
      icon={running ? LoaderCircle : ICON[r.tool]} spin={running} verb={r.tool === 'other' ? r.name : TOOL_WORDS[r.tool][0]}
      target={r.target.split('\n')[0]} mono={r.tool === 'run'} meta={meta} open={open} onToggle={onToggle}
    >
      {body ? (
        <>
          {long && <pre className={`${PRE} whitespace-pre-wrap`}>{r.target}</pre>}
          {r.diff && <Diff text={r.diff} />}
          {out && <pre className={`${PRE} whitespace-pre-wrap`}>{out}</pre>}
        </>
      ) : undefined}
    </Fold>
  );
}

function Stream({ rows, showThinking, actionsOnly, now }: { rows: WatchRow[]; showThinking: boolean; actionsOnly: boolean; now: number }) {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  // Open on their own: whatever is running, and the latest change.
  const lastDiff = rows.findLast((r) => r.kind === 'tool' && r.diff);
  return (
    <>
      {rows.map((r, i) => {
        const key = r.kind === 'tool' ? r.id : `${i}`;
        const open = toggled[key] ?? (r.kind === 'tool' && (r.state === 'running' || r === lastDiff));
        const onToggle = () => setToggled((t) => ({ ...t, [key]: !open }));
        if (r.kind === 'tool') return <Tool key={key} r={r} open={open} onToggle={onToggle} now={now} />;
        if (r.kind === 'error')
          return (
            <p key={key} className="flex items-start gap-2 px-1.5 py-1 text-[13px]">
              <X aria-hidden className="mt-0.5 ml-5.5 size-3.5 shrink-0 text-bad" />
              <span className="min-w-0 whitespace-pre-wrap break-words"><b className="text-bad">Error</b> {r.text}</span>
            </p>
          );
        if (r.kind === 'cut') return <p key={key} className="px-1.5 py-2 text-xs text-dim">The log reached its size limit. The rest of this run is not shown.</p>;
        if (actionsOnly) return null;
        if (r.kind === 'say') return <div key={key} className="break-words py-1 pl-7"><Markdown text={r.text} /></div>;
        if (r.kind === 'prompt')
          return (
            <Fold key={key} icon={MessageSquare} verb="Masna asked" target={r.text.split('\n')[0]} open={open} onToggle={onToggle}>
              <div className={`break-words py-1 ${SMALL}`}><Markdown text={r.text} /></div>
            </Fold>
          );
        if (!showThinking) return null;
        return (
          <Fold key={key} icon={Lightbulb} verb="Thinking" tone="text-agent" target={r.text.split('\n')[0]} open={open} onToggle={onToggle}>
            <div className={`break-words [&_.text-sm]:text-dim ${SMALL}`}><Markdown text={r.text} /></div>
            <p className="mt-1 text-[11px] text-dim">A summary written by the model. The raw thinking is not available.</p>
          </Fold>
        );
      })}
    </>
  );
}

function Todo({ items }: { items: FoldedRun['todo'] }) {
  return (
    <ul className="mt-1.5 flex flex-col gap-1 text-[13px]">
      {items.map((t, i) => (
        <li key={i} className={`flex items-center gap-2 ${t.status === 'doing' ? 'font-semibold' : 'text-dim'}`}>
          {t.status === 'done' ? <Check aria-hidden className="size-3.5 shrink-0 text-ok" /> : t.status === 'doing' ? <LoaderCircle aria-hidden className="size-3.5 shrink-0 text-masna motion-safe:animate-spin" /> : <Circle aria-hidden className="size-3.5 shrink-0" />}
          <span className="sr-only">{t.status === 'done' ? 'Done: ' : t.status === 'doing' ? 'In progress: ' : 'To do: '}</span>
          {t.text}
        </li>
      ))}
    </ul>
  );
}

const PILL = CHIP_BASE;

export function WatchPanel({ d, runId, full, backTo, onClose, onFull, onRun }: {
  d: TaskDetail;
  runId: number;
  /** The panel covers the whole task instead of standing beside it. */
  full: boolean;
  /** The name of the tab the run was opened from, which is where Back returns. */
  backTo: string;
  /** Leaves the run. */
  onClose: () => void;
  onFull: (full: boolean) => void;
  onRun: (run: number) => void;
}) {
  const { feed, error, run } = useRunFeed(d.task.id, runId);
  const agentRuns = d.runs.filter(isAgentRun);
  const meta = feed?.run ?? agentRuns.find((r) => r.id === runId);
  const live = Boolean(meta) && !meta!.endedAt;
  const now = useNow(live ? 1000 : 60_000);
  const [detail, setDetail] = usePref('sf-watch-detail', 'all');
  const [thinking, setThinking] = usePref('sf-watch-thinking', 'on');
  const [todoOpen, setTodoOpen] = usePref('sf-watch-todo', 'open');
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => setFollow(true), [runId]);
  useEffect(() => {
    if (follow && live && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [follow, live, run, full, detail, thinking]);

  const controls = panelControls(full, backTo);
  const Back = (
    <button type="button" onClick={onClose} title={controls.back.label} aria-label={controls.back.label} className={`sf-tap inline-flex items-center gap-1.5 rounded text-[13px] text-dim hover:text-ink ${FOCUS}`}>
      <ArrowLeft aria-hidden className="size-3.5" />
      {controls.back.text}
    </button>
  );
  if (!meta) {
    return (
      <div className="flex flex-col gap-3 p-4 xl:p-6">
        {Back}
        <p className="text-sm text-dim">{error ?? 'No such agent run on this task.'}</p>
      </div>
    );
  }

  const agent = AGENTS[meta.runner] ?? meta.runner;
  const role = ROLES[meta.role] ?? meta.role;
  const took = (meta.endedAt ? Date.parse(meta.endedAt) : now) - Date.parse(meta.startedAt);
  const recorded = feed?.recorded ?? true;
  const thought = run.rows.some((r) => r.kind === 'think');
  const model = feed?.run.model ?? run.model;
  // How many of each role so far, so a second fix reads as "Fix 2".
  const seen: Record<string, number> = {};
  const chips = agentRuns.map((r) => ({ r, n: (seen[r.role] = (seen[r.role] ?? 0) + 1) }));
  const seg = (on: boolean) => `rounded px-2.5 py-1 text-xs ${on ? 'bg-panel font-medium text-ink ring-1 ring-line-2' : 'text-dim hover:text-ink'}`;

  const todo = run.todo.length > 0 && (
    <section aria-label="Agent's to-do list" className="shrink-0 rounded-lg border border-line px-3 py-2">
      <button type="button" aria-expanded={full || todoOpen === 'open'} onClick={() => setTodoOpen(todoOpen === 'open' ? 'closed' : 'open')} className={`sf-tap flex w-full items-center gap-1.5 rounded text-[13px] font-semibold ${FOCUS}`}>
        {full || todoOpen === 'open' ? <ChevronDown aria-hidden className="size-3.5" /> : <ChevronRight aria-hidden className="size-3.5" />}
        Agent’s to-do list
        <span className="ml-auto text-xs font-normal text-dim">{run.todo.filter((t) => t.status === 'done').length} of {run.todo.length}</span>
      </button>
      {(full || todoOpen === 'open') && <div className="relative max-h-40 overflow-auto"><Todo items={run.todo} /></div>}
    </section>
  );

  // The answer is normally the last message in the stream. It gets its own block only when no message
  // shown there is it: a run with no recorded steps, or with the messages filtered out.
  const answer = !live && (run.result?.text || meta.summary);
  const said = detail !== 'actions' && run.rows.some((r) => r.kind === 'say' && r.text.trim() === String(answer).trim());
  const banner = answer && !said && (
    <section aria-label="Result" className={`break-words rounded-lg px-3 py-1 ${SMALL} ${meta.ok ? 'bg-ok-bg' : 'bg-bad-bg'}`}>
      <Markdown text={answer} />
    </section>
  );

  const main = (
    <div className={`flex min-w-0 flex-col gap-2.5 xl:min-h-0 xl:flex-1 ${full ? 'xl:px-12 xl:pt-4' : 'xl:px-5 xl:pt-3.5'}`}>
      <div className="flex items-center justify-between gap-2">
        {Back}
        {/* Only where the panel can stand beside the task; on a narrow screen it is the page already. */}
        <button type="button" onClick={() => onFull(controls.size.to === 'full')} title={controls.size.label} aria-label={controls.size.label} className={`hidden h-8 items-center gap-1.5 rounded-md px-2 text-xs text-dim hover:bg-sunk hover:text-ink xl:inline-flex ${FOCUS}`}>
          {full ? <Minimize2 aria-hidden className="size-3.5" /> : <Maximize2 aria-hidden className="size-3.5" />}
          {controls.size.text}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="text-xl font-semibold tracking-tight">{role}</h2>
        {live ? (
          <span className={`${PILL} bg-masna-bg text-masna`}>
            <span aria-hidden className="size-2 rounded-full bg-masna motion-safe:animate-pulse" />
            Live · <span className="mono">{timer(took)}</span>
          </span>
        ) : (
          <span className={`${PILL} ${meta.ok ? 'bg-ok-bg text-ok' : 'bg-bad-bg text-bad'}`}>
            {meta.ok ? <Check aria-hidden className="size-3" /> : <X aria-hidden className="size-3" />}
            {meta.ok ? 'Finished in' : 'Failed after'} {durationText(took)}
          </span>
        )}
      </div>
      <p className="text-xs text-dim">
        {[agent, model, run.actions ? `${run.actions} action${run.actions === 1 ? '' : 's'}` : null, run.files.length ? `${run.files.length} file${run.files.length === 1 ? '' : 's'} changed` : null,
          !live && feed?.run.costUsd !== undefined ? usd(feed.run.costUsd) : null].filter(Boolean).join(' · ')}
      </p>
      {chips.length > 1 && (
        <nav aria-label="Agent runs of this task" className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-line pb-2.5">
          {chips.map(({ r, n }) => (
            <button key={r.id} type="button" aria-current={r.id === runId ? 'true' : undefined} onClick={() => onRun(r.id)} className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line-2 px-2.5 py-1 text-xs max-md:min-h-10 hover:bg-sunk ${r.id === runId ? 'bg-sunk font-semibold' : ''} ${FOCUS}`}>
              {!r.endedAt ? <span aria-hidden className="size-2 rounded-full bg-masna motion-safe:animate-pulse" /> : r.ok ? <Check aria-hidden className="size-3 text-ok" /> : <X aria-hidden className="size-3 text-bad" />}
              {ROLES[r.role] ?? r.role}{n > 1 ? ` ${n}` : ''}
            </button>
          ))}
        </nav>
      )}
      {!full && todo}
      {recorded && run.rows.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2">
          <div role="group" aria-label="How much to show" className="inline-flex rounded-md bg-sunk p-0.5">
            <button type="button" aria-pressed={detail !== 'actions'} onClick={() => setDetail('all')} className={seg(detail !== 'actions')}>Everything</button>
            <button type="button" aria-pressed={detail === 'actions'} onClick={() => setDetail('actions')} className={seg(detail === 'actions')}>Actions only</button>
          </div>
          {thought && <Switch on={thinking === 'on'} label="Show thinking" onToggle={() => setThinking(thinking === 'on' ? 'off' : 'on')} />}
        </div>
      )}
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (live) setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 32);
        }}
        className="relative flex max-h-[70vh] flex-col gap-0.5 overflow-y-auto pb-3 [&>*]:shrink-0 xl:max-h-none xl:min-h-0 xl:flex-1"
      >
        {!feed && !error && <Skeleton layout="lines" rows={5} label="Loading the run" />}
        {feed && !recorded && (
          <p className="rounded-lg border border-dashed border-line p-3 text-[13px] text-dim">
            {live
                ? 'Nothing recorded yet for this run.'
                : 'This run ran before the watch view was added, so its steps were not recorded. Only its result is shown.'}
            {feed.run.logPath && <span className="mono mt-1 block break-all text-[11px]">{feed.run.logPath}</span>}
          </p>
        )}
        <Stream key={runId} rows={run.rows} showThinking={thinking === 'on'} actionsOnly={detail === 'actions'} now={now} />
        {recorded && run.rows.length === 1 && live && <p className="px-1.5 py-1 text-[13px] text-dim">Waiting for the first message…</p>}
        {banner}
        {!live && recorded && !thought && run.actions > 0 && <p className="px-1.5 py-2 text-xs text-dim">The model sent no thinking summary for this run.</p>}
      </div>
      {error && <p className="shrink-0 text-xs text-bad">{error} Trying again.</p>}
      {live && recorded && (
        <div className="flex shrink-0 items-center gap-2.5 border-t border-line py-3 text-[13px]">
          <LoaderCircle aria-hidden className="size-3.5 shrink-0 text-masna motion-safe:animate-spin" />
          <span className="min-w-0 flex-1 truncate">{doing(run)}</span>
          <Switch on={follow} label="Following latest" onToggle={() => setFollow(!follow)} />
        </div>
      )}
    </div>
  );

  if (!full) return main;
  return (
    <div className="flex min-w-0 flex-1 flex-col xl:min-h-0 xl:flex-row xl:bg-panel">
      {main}
      <aside aria-label="About this run" className="relative flex shrink-0 flex-col gap-6 border-line p-4 text-[13px] xl:w-80 xl:overflow-y-auto xl:border-l xl:p-5">
        {todo}
        <section>
          <h3 className="font-semibold">Files changed{live ? ' so far' : ''}</h3>
          {run.files.length === 0 ? (
            <p className="mt-1 text-dim">None.</p>
          ) : (
            <ul className="mt-1.5">
              {run.files.map((f) => (
                <li key={f.path} className="flex items-center gap-2 py-0.5">
                  <FileText aria-hidden className="size-3.5 shrink-0 text-dim" />
                  <span className="min-w-0 flex-1 break-all">{f.path}</span>
                  <Counts added={f.added} removed={f.removed} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h3 className="font-semibold">This run</h3>
          <dl className="mt-1.5 grid grid-cols-[90px_minmax(0,1fr)] gap-y-1">
            <dt className="text-dim">Agent</dt>
            <dd>{agent}</dd>
            {model && (<><dt className="text-dim">Model</dt><dd className="mono break-all text-xs">{model}</dd></>)}
            <dt className="text-dim">Started</dt>
            <dd className="mono text-xs">{new Date(meta.startedAt).toLocaleTimeString([], { hourCycle: 'h23' })}</dd>
            {feed?.timeLimitMinutes && (<><dt className="text-dim">Time limit</dt><dd>{feed.timeLimitMinutes} min</dd></>)}
            {feed?.containerCpus && (<><dt className="text-dim">Container</dt><dd>{feed.containerCpus} CPUs, {feed.containerMemoryGb} GB</dd></>)}
            <dt className="text-dim">Cost</dt>
            <dd>{live ? 'shown when it ends' : feed?.run.costUsd !== undefined ? usd(feed.run.costUsd) : 'not reported'}</dd>
          </dl>
        </section>
      </aside>
    </div>
  );
}
