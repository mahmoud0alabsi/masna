'use client';

// One agent run, as it happens or afterwards: what it was asked, what it said, what it did.
// Everything shown here is the agent's own output, so it is only ever plain text.

import { Markdown } from '../Markdown';
import {
  ArrowLeft, Check, ChevronDown, ChevronRight, Circle, FileText, Lightbulb, LoaderCircle, Maximize2, MessageSquare, Minimize2, Pencil,
  Search, SquareTerminal, Wrench, X, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { RunTool, TaskDetail } from '@api/types.ts';
import { durationText, usd } from '../../lib/format';
import { timer } from '../../lib/timeline';
import { doing, TOOL_WORDS, type FoldedRun, type ToolRow, type WatchRow } from '../../lib/watch';
import { useNow } from '../useNow';
import { useRunFeed } from './useRunFeed';

const AGENTS: Record<string, string> = { 'claude-code': 'Claude Code', claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
const ROLES: Record<string, string> = { plan: 'Plan', build: 'Build', review: 'Review', challenge: 'Challenge', fix: 'Fix' };
export const isAgentRun = (r: { runner: string }) => r.runner in AGENTS;
const ICON: Record<RunTool, LucideIcon> = { read: FileText, edit: Pencil, write: Pencil, run: SquareTerminal, search: Search, other: Wrench };
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-st-working';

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
    <button type="button" role="switch" aria-checked={on} onClick={onToggle} className={`inline-flex items-center gap-1.5 rounded text-xs text-dim hover:text-ink ${FOCUS}`}>
      {label}
      <span aria-hidden className={`relative h-[15px] w-[26px] rounded-full ${on ? 'bg-st-working' : 'bg-line'}`}>
        <span className={`absolute top-0.5 size-[11px] rounded-full bg-white ${on ? 'right-0.5' : 'left-0.5'}`} />
      </span>
    </button>
  );
}

const Counts = ({ added, removed }: { added?: number; removed?: number }) => (
  <span className="mono whitespace-nowrap">
    {added ? <b className="text-st-done">+{added}</b> : null} {removed ? <b className="text-st-stuck">−{removed}</b> : null}
  </span>
);

const PRE = 'mt-1 max-h-72 overflow-auto rounded-md border border-line bg-bg px-2.5 py-2 font-mono text-[11.5px] leading-[1.6]';

function Diff({ text }: { text: string }) {
  return (
    <pre className={PRE}>
      {text.split('\n').map((l, i) => (
        <span key={i} className={`block whitespace-pre ${l.startsWith('+') ? 'bg-st-done/15' : l.startsWith('-') ? 'bg-st-stuck/15' : ''}`}>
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
        <button type="button" aria-expanded={open} onClick={onToggle} className={`${cls} hover:bg-raise ${FOCUS}`}>{head}</button>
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
    <span className="mono text-st-working">running · {timer(now - Date.parse(r.at))}</span>
  ) : r.state === 'failed' ? (
    <span className="text-st-stuck">failed</span>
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
              <X aria-hidden className="mt-0.5 ml-5.5 size-3.5 shrink-0 text-st-stuck" />
              <span className="min-w-0 whitespace-pre-wrap break-words"><b className="text-st-stuck">Error</b> {r.text}</span>
            </p>
          );
        if (r.kind === 'cut') return <p key={key} className="px-1.5 py-2 text-xs text-dim">The log reached its size limit. The rest of this run is not shown.</p>;
        if (actionsOnly) return null;
        if (r.kind === 'say') return <p key={key} className="whitespace-pre-wrap break-words py-1.5 pl-7 text-sm">{r.text}</p>;
        if (r.kind === 'prompt')
          return (
            <Fold key={key} icon={MessageSquare} verb="Masna asked" target={r.text.split('\n')[0]} open={open} onToggle={onToggle}>
              <pre className={`${PRE} whitespace-pre-wrap`}>{r.text}</pre>
            </Fold>
          );
        if (!showThinking) return null;
        return (
          <Fold key={key} icon={Lightbulb} verb="Thinking" tone="text-violet" target={r.text.split('\n')[0]} open={open} onToggle={onToggle}>
            <p className="whitespace-pre-wrap text-[13px] text-dim">{r.text}</p>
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
          {t.status === 'done' ? <Check aria-hidden className="size-3.5 shrink-0 text-st-done" /> : t.status === 'doing' ? <LoaderCircle aria-hidden className="size-3.5 shrink-0 text-st-working motion-safe:animate-spin" /> : <Circle aria-hidden className="size-3.5 shrink-0" />}
          <span className="sr-only">{t.status === 'done' ? 'Done: ' : t.status === 'doing' ? 'In progress: ' : 'To do: '}</span>
          {t.text}
        </li>
      ))}
    </ul>
  );
}

const PILL = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold';

export function WatchPanel({ d, runId, full, onClose, onFull, onRun }: { d: TaskDetail; runId: number; full: boolean; onClose: () => void; onFull: (full: boolean) => void; onRun: (run: number) => void }) {
  const { feed, error, run } = useRunFeed(d.task.id, runId);
  const agentRuns = d.runs.filter(isAgentRun);
  const meta = feed?.run ?? agentRuns.find((r) => r.id === runId);
  const live = Boolean(meta) && !meta!.endedAt;
  const now = useNow(live ? 1000 : 60_000);
  const [detail, setDetail] = usePref('sf-watch-detail', 'all');
  const [thinking, setThinking] = usePref('sf-watch-thinking', 'on');
  const [todoOpen, setTodoOpen] = usePref('sf-watch-todo', 'open');
  const [follow, setFollow] = useState(true);
  const [opened, setOpened] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => setFollow(true), [runId]);
  useEffect(() => {
    if (follow && live && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [follow, live, run, full, detail, thinking]);

  const Back = (
    <button type="button" onClick={onClose} className={`inline-flex items-center gap-1.5 rounded text-[13px] text-dim hover:text-ink ${FOCUS}`}>
      <ArrowLeft aria-hidden className="size-3.5" />
      {full ? `Task #${d.task.id}` : 'Timeline'}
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
  const seg = (on: boolean) => `rounded px-2.5 py-1 text-xs ${on ? 'bg-panel font-semibold text-ink shadow-[0_0_0_1px_var(--line)]' : 'text-dim hover:text-ink'}`;

  const todo = run.todo.length > 0 && (
    <section aria-label="Agent's to-do list" className="shrink-0 rounded-lg border border-line px-3 py-2">
      <button type="button" aria-expanded={full || todoOpen === 'open'} onClick={() => setTodoOpen(todoOpen === 'open' ? 'closed' : 'open')} className={`flex w-full items-center gap-1.5 rounded text-[13px] font-semibold ${FOCUS}`}>
        {full || todoOpen === 'open' ? <ChevronDown aria-hidden className="size-3.5" /> : <ChevronRight aria-hidden className="size-3.5" />}
        Agent’s to-do list
        <span className="ml-auto text-xs font-normal text-dim">{run.todo.filter((t) => t.status === 'done').length} of {run.todo.length}</span>
      </button>
      {(full || todoOpen === 'open') && <div className="max-h-40 overflow-auto"><Todo items={run.todo} /></div>}
    </section>
  );

  // The whole answer, as markdown. A recorded run also has its steps below, so a long one starts folded.
  const answer = !live && (run.result?.text || meta.summary);
  const long = recorded && typeof answer === 'string' && answer.length > 300;
  const folded = long && opened !== runId;
  const banner = answer && (
    <section aria-label="Result" className={`rounded-lg px-3 py-1 ${meta.ok ? 'bg-st-done/10' : 'bg-st-stuck/10'}`}>
      <div className={`break-words [&_.text-sm]:text-[13px] ${folded ? 'max-h-24 overflow-hidden [mask-image:linear-gradient(black_60%,transparent)]' : ''}`}>
        <Markdown text={answer} />
      </div>
      {long && (
        <button type="button" aria-expanded={!folded} onClick={() => setOpened(folded ? runId : null)} className={`rounded py-1 text-xs font-semibold text-dim hover:text-ink ${FOCUS}`}>
          {folded ? 'Show full result' : 'Show less'}
        </button>
      )}
    </section>
  );

  const main = (
    <div className={`flex min-w-0 flex-col gap-2.5 xl:min-h-0 xl:flex-1 ${full ? 'xl:px-12 xl:pt-4' : 'xl:px-5 xl:pt-3.5'}`}>
      <div className="flex items-center justify-between gap-2">
        {Back}
        <button type="button" onClick={() => onFull(!full)} title={full ? 'Back to the side panel' : 'Full screen'} aria-label={full ? 'Back to the side panel' : 'Full screen'} className={`hidden size-8 place-items-center rounded-md text-dim hover:bg-raise hover:text-ink xl:grid ${full ? '' : 'mr-9'} ${FOCUS}`}>
          {full ? <Minimize2 aria-hidden className="size-4" /> : <Maximize2 aria-hidden className="size-4" />}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="text-xl font-semibold tracking-tight">{role}</h2>
        {live ? (
          <span className={`${PILL} bg-st-working/10 text-st-working`}>
            <span aria-hidden className="size-2 rounded-full bg-st-working motion-safe:animate-pulse" />
            Live · <span className="mono">{timer(took)}</span>
          </span>
        ) : (
          <span className={`${PILL} ${meta.ok ? 'bg-st-done/10 text-st-done' : 'bg-st-stuck/10 text-st-stuck'}`}>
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
            <button key={r.id} type="button" aria-current={r.id === runId ? 'true' : undefined} onClick={() => onRun(r.id)} className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line px-2.5 py-1 text-xs hover:bg-raise ${r.id === runId ? 'bg-raise font-semibold' : ''} ${FOCUS}`}>
              {!r.endedAt ? <span aria-hidden className="size-2 rounded-full bg-st-working motion-safe:animate-pulse" /> : r.ok ? <Check aria-hidden className="size-3 text-st-done" /> : <X aria-hidden className="size-3 text-st-stuck" />}
              {ROLES[r.role] ?? r.role}{n > 1 ? ` ${n}` : ''}
            </button>
          ))}
        </nav>
      )}
      {!full && todo}
      {recorded && run.rows.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2">
          <div role="group" aria-label="How much to show" className="inline-flex rounded-md bg-raise p-0.5">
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
        className="flex max-h-[70vh] flex-col gap-0.5 overflow-y-auto pb-3 [&>*]:shrink-0 xl:max-h-none xl:min-h-0 xl:flex-1"
      >
        {!feed && !error && <p className="text-sm text-dim">Loading…</p>}
        {feed && !recorded && (
          <p className="rounded-lg border border-dashed border-line p-3 text-[13px] text-dim">
            {meta.runner === 'opencode'
              ? 'OpenCode runs cannot be watched yet. Its result shows here when it ends.'
              : live
                ? 'Nothing recorded yet for this run.'
                : 'This run ran before the watch view was added, so its steps were not recorded. Only its result is shown.'}
            {feed.run.logPath && <span className="mono mt-1 block break-all text-[11px]">{feed.run.logPath}</span>}
          </p>
        )}
        {banner}
        <Stream key={runId} rows={run.rows} showThinking={thinking === 'on'} actionsOnly={detail === 'actions'} now={now} />
        {recorded && run.rows.length === 1 && live && <p className="px-1.5 py-1 text-[13px] text-dim">Waiting for the first message…</p>}
        {!live && recorded && !thought && run.actions > 0 && <p className="px-1.5 py-2 text-xs text-dim">The model sent no thinking summary for this run.</p>}
      </div>
      {error && <p className="shrink-0 text-xs text-st-stuck">{error} Trying again.</p>}
      {live && recorded && (
        <div className="flex shrink-0 items-center gap-2.5 border-t border-line py-3 text-[13px]">
          <LoaderCircle aria-hidden className="size-3.5 shrink-0 text-st-working motion-safe:animate-spin" />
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
      <aside aria-label="About this run" className="flex shrink-0 flex-col gap-6 border-line p-4 text-[13px] xl:w-80 xl:overflow-y-auto xl:border-l xl:p-5">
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
            <dt className="text-dim">Cost</dt>
            <dd>{live ? 'shown when it ends' : feed?.run.costUsd !== undefined ? usd(feed.run.costUsd) : 'not reported'}</dd>
          </dl>
        </section>
      </aside>
    </div>
  );
}
