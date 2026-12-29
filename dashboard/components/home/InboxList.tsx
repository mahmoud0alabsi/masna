'use client';

// The Inbox's list: what needs you, what the agents are doing, what finished this week. One row
// each, in the colour of whoever acts; a row opens the task (or the pull request, when no task
// opened it). The same list stands beside an open task, with that task's row marked.

import { Ban, Check, ChevronRight, CircleAlert, FileText, GitPullRequest, ShieldCheck, Sparkles, type LucideIcon, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { riskChip } from '../../lib/chip';
import { barParts, readBarText } from '../../lib/diff';
import { ago, durationText } from '../../lib/format';
import { inboxOrder, type Inbox, type InboxIcon, type InboxRow } from '../../lib/inbox';
import { inboxStep, moveSelection } from '../../lib/nav';
import type { Actor } from '../../lib/tasks';
import { Chip } from '../Chip';
import { Spinner } from '../LoadingLine';
import { ReadBar } from '../diff/ReadBar';
import { keysBlocked } from '../shellEvents';
import { InboxSelect } from '../useInbox';
import { useRoute } from '../useRoute';
import { SetupNotice } from './SetupNotice';
import { KBD } from '../TopBar';

const INK: Record<Actor, string> = { you: 'text-you', bad: 'text-bad', agent: 'text-agent', masna: 'text-masna', ok: 'text-ok', off: 'text-faint' };
const DOT: Record<Actor, string> = { you: 'bg-you', bad: 'bg-bad', agent: 'bg-agent', masna: 'bg-masna', ok: 'bg-ok', off: 'bg-faint' };
const ICON: Record<InboxIcon, LucideIcon> = { review: GitPullRequest, plan: FileText, stuck: CircleAlert, agent: Sparkles, gate: ShieldCheck, merging: Loader2, done: Check, cancelled: Ban };
const RISK: Record<string, string> = { low: 'Low risk', medium: 'Medium risk', high: 'High risk' };

const rowId = (r: InboxRow) => `inbox-row-${r.key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

interface RowProps {
  r: InboxRow;
  quiet: boolean;
  on: boolean;
  /** Its task is being read into the pane beside the list. */
  busy: boolean;
  href: string;
  now: number;
  onOpen?: (r: InboxRow) => void;
  extra?: ReactNode;
}

function Row({ r, quiet, on, busy, href, now, onOpen, extra }: RowProps) {
  const Icon = ICON[r.icon];
  const when = r.runningSince ? `${durationText(now - Date.parse(r.runningSince))} in` : ago(r.at, now);
  // While its task loads, the row's time gives its place to the wait; nothing else in the row moves.
  const time = busy ? (
    <>
      <Spinner className="my-px block size-3.5 text-masna" />
      <span className="sr-only">Loading</span>
    </>
  ) : (
    when
  );
  return (
    <li id={rowId(r)} className={`scroll-my-10 rounded-lg ${on ? 'bg-sunk ring-1 ring-line ring-inset' : 'hover:bg-sunk/60'}`}>
      <Link
        href={href}
        aria-current={on ? 'page' : undefined}
        // The fuller reason the row has no room for.
        title={r.size || r.chip ? r.reason : undefined}
        onClick={(e) => {
          // A plain click opens it beside the list; a modified one (new tab) follows the link.
          if (!onOpen || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          onOpen(r);
        }}
        className="flex items-start gap-2.5 rounded-lg px-2.5 py-[9px] focus-visible:-outline-offset-2"
      >
        <span aria-hidden className="mt-px grid size-[18px] shrink-0 place-items-center">
          <Icon className={`size-[15px] ${INK[r.actor]} ${r.icon === 'merging' ? 'motion-safe:animate-spin' : ''}`} strokeWidth={1.75} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          {!quiet && (
            <span className={`flex justify-between gap-2 text-xs font-medium ${INK[r.actor]}`}>
              {r.kicker}
              <span className="shrink-0 font-normal text-faint">{time}</span>
            </span>
          )}
          <span className={`text-[13px] leading-[1.35] ${quiet ? 'font-[450] text-dim' : 'font-medium text-ink'}`}>{r.title}</span>
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-dim">
            <span>
              {r.project} {r.ref}
            </span>
            {r.risk && RISK[r.risk] && <Chip tone={riskChip(r.risk)}>{RISK[r.risk]}</Chip>}
            {r.chip && <Chip>{r.chip}</Chip>}
            {r.size && <span>{r.size}</span>}
            {!r.size && !r.chip && r.reason && <span className="line-clamp-2 min-w-0 break-words">{r.reason}</span>}
            {quiet && (
              // What happened is the icon and its colour; in words here for a screen reader and on hover.
              <span className="ml-auto shrink-0 text-faint" title={`${r.kicker}, ${when}`}>
                <span className="sr-only">{r.kicker}, </span>
                {time}
              </span>
            )}
          </span>
          {/* What to read of its pull request, while it waits: the three-part bar and the count in words. */}
          {!quiet && r.read && (
            <>
              <ReadBar parts={barParts(r.read)} className="mt-1" />
              <span className="text-xs text-dim">{readBarText(r.read)}</span>
            </>
          )}
        </span>
      </Link>
      {extra}
    </li>
  );
}

interface ListProps {
  now: number;
  /** The task whose row is marked as open. */
  selected?: number | null;
  /** The marked row's task is still being read. */
  busy?: boolean;
  /** Where a row goes; its own page when not given. */
  hrefOf?: (r: InboxRow) => string;
  /** Opens a row's task in place instead of following the link. Rows without a task still follow it. */
  onOpen?: (r: InboxRow) => void;
  /** Something under a row, such as what its agent is doing right now. */
  extra?: (r: InboxRow) => ReactNode;
}

function Group({ id, title, who, count, rows, empty, quiet = false, ...p }: { id: string; title: string; who: Actor; count: number; rows: InboxRow[]; empty: string; quiet?: boolean } & ListProps) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="flex items-center gap-2 px-2.5 pt-3 pb-[5px] text-xs font-medium text-dim">
        <span aria-hidden className={`size-[7px] rounded-full ${DOT[who]}`} />
        {title}
        <span className="font-normal text-faint">{count}</span>
      </h2>
      {rows.length === 0 ? (
        <p className="px-2.5 pt-1 pb-2 text-[13px] text-faint">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-px">
          {rows.map((r) => (
            <Row key={r.key} r={r} quiet={quiet} on={r.task !== undefined && r.num === p.selected} busy={Boolean(p.busy) && r.task !== undefined && r.num === p.selected} href={p.hrefOf ? p.hrefOf(r) : r.href} now={p.now} onOpen={p.onOpen && r.task !== undefined ? p.onOpen : undefined} extra={p.extra?.(r)} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Folded until asked for; open by itself when the open task is one of them. */
function CancelledGroup({ rows, ...p }: { rows: InboxRow[] } & ListProps) {
  const holdsOpen = rows.some((r) => r.num === p.selected);
  const [asked, setAsked] = useState<boolean | null>(null);
  const open = asked ?? holdsOpen;
  return (
    <section aria-labelledby="inbox-cancelled">
      <h2 id="inbox-cancelled" className="pt-3 pb-[5px] text-xs font-medium text-dim">
        <button type="button" aria-expanded={open} onClick={() => setAsked(!open)} className="sf-tap flex w-full items-center gap-2 rounded-md px-2.5 text-left hover:text-ink focus-visible:-outline-offset-2">
          <ChevronRight aria-hidden className={`-mx-[2.5px] size-3 text-faint ${open ? 'rotate-90' : ''}`} />
          Cancelled this week
          <span className="font-normal text-faint">{rows.length}</span>
        </button>
      </h2>
      {open && (
        <ul className="flex flex-col gap-px">
          {rows.map((r) => (
            <Row key={r.key} r={r} quiet on={r.num === p.selected} busy={Boolean(p.busy) && r.num === p.selected} href={p.hrefOf ? p.hrefOf(r) : r.href} now={p.now} onOpen={p.onOpen} extra={p.extra?.(r)} />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * `needsYou` is the one count of what waits for you (needsYouTotal), the same number the sidebar
 * badge shows; the rows under it come from the same marks of the engine. With `keys`, J and K move
 * through the rows and open each one, and the list says so at its foot.
 */
export function InboxList({
  inbox,
  needsYou,
  doneLimit,
  keys = false,
  columns = false,
  ...p
}: { inbox: Inbox; needsYou: number; /** Show only this many finished rows, and say how many more there are. */ doneLimit?: number; keys?: boolean; /** On a very wide window, what is finished stands beside what is open. */ columns?: boolean } & ListProps) {
  const router = useRouter();
  const route = useRoute();
  // The Inbox itself (every project's, one project's, or its list beside an open task) says what
  // is left of setup; the same list beside a task opened from elsewhere does not.
  const onInbox = useContext(InboxSelect) !== null || route?.kind === 'home' || (route?.kind === 'project' && route.tab === 'inbox');
  const done = doneLimit === undefined ? inbox.done : inbox.done.slice(0, doneLimit);
  const more = inbox.done.length - done.length;
  // The latest rows and handlers, for the one key listener.
  const live = useRef({ inbox, done, p });
  live.current = { inbox, done, p };
  useEffect(() => {
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      const step = inboxStep(e, keysBlocked(e.target));
      if (!step) return;
      const { inbox, done, p } = live.current;
      // In place only tasks can open; otherwise every row is a page to go to.
      const rows = inboxOrder({ ...inbox, done }).filter((r) => !p.onOpen || r.task !== undefined);
      const at = rows.find((r) => r.task !== undefined && r.num === p.selected) ?? null;
      const next = moveSelection(rows, at, step);
      if (!next || next === at) return;
      e.preventDefault();
      if (p.onOpen && next.task !== undefined) p.onOpen(next);
      else router.push(p.hrefOf ? p.hrefOf(next) : next.href);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys, router]);
  // Keep the open row in sight as J and K move it.
  const selectedKey = inboxOrder(inbox).find((r) => r.task !== undefined && r.num === p.selected)?.key;
  useEffect(() => {
    if (!keys || !selectedKey) return;
    const row = inboxOrder(live.current.inbox).find((r) => r.key === selectedKey);
    if (row) document.getElementById(rowId(row))?.scrollIntoView({ block: 'nearest' });
  }, [keys, selectedKey]);

  return (
    <div className="flex flex-1 flex-col gap-px">
      {onInbox && <SetupNotice />}
      <div className={columns ? 'flex flex-col gap-px 2xl:grid 2xl:grid-cols-2 2xl:items-start 2xl:gap-8' : 'contents'}>
      <div className={columns ? 'flex min-w-0 flex-col gap-px' : 'contents'}>
      <Group id="inbox-needs" title="Needs you" who="you" count={needsYou} rows={inbox.needs} empty="Nothing waits for you." {...p} />
      <Group id="inbox-working" title="In progress" who="agent" count={inbox.working.length} rows={inbox.working} empty="No agent is working right now." {...p} />
      </div>
      <div className={columns ? 'flex min-w-0 flex-col gap-px' : 'contents'}>
      {inbox.done.length > 0 && <Group id="inbox-done" title="Done this week" who="ok" count={inbox.done.length} rows={done} empty="" quiet {...p} />}
      {more > 0 && <p className="px-2.5 pl-[38px] text-xs text-faint">And {more} more. Each project’s Inbox lists them all.</p>}
      {inbox.cancelled.length > 0 && <CancelledGroup rows={inbox.cancelled} {...p} />}
      </div>
      </div>
      {keys && (
        <p className="mt-auto hidden items-center gap-1 px-2.5 pt-3.5 text-xs text-faint md:flex">
          Keys: <kbd className={KBD}>J</kbd>
          <kbd className={KBD}>K</kbd> move
        </p>
      )}
    </div>
  );
}
