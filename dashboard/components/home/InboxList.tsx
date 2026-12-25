'use client';

// The Inbox's three groups: what needs you, what the agents are doing, what finished this week.
// One row each, in the colour of whoever acts; a row opens the task (or the pull request, when no
// task opened it).

import { Check, CircleAlert, FileText, GitPullRequest, ShieldCheck, Sparkles, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { riskChip } from '../../lib/chip';
import { ago, durationText } from '../../lib/format';
import type { Inbox, InboxIcon, InboxRow } from '../../lib/inbox';
import type { Actor } from '../../lib/tasks';
import { Chip } from '../Chip';

const INK: Record<Actor, string> = { you: 'text-you', bad: 'text-bad', agent: 'text-agent', masna: 'text-masna', ok: 'text-ok', off: 'text-faint' };
const DOT: Record<Actor, string> = { you: 'bg-you', bad: 'bg-bad', agent: 'bg-agent', masna: 'bg-masna', ok: 'bg-ok', off: 'bg-faint' };
const ICON: Record<InboxIcon, LucideIcon> = { review: GitPullRequest, plan: FileText, stuck: CircleAlert, agent: Sparkles, gate: ShieldCheck, done: Check };
const RISK: Record<string, string> = { low: 'Low risk', medium: 'Medium risk', high: 'High risk' };

function Row({ r, quiet, showProject, now }: { r: InboxRow; quiet: boolean; showProject: boolean; now: number }) {
  const Icon = ICON[r.icon];
  const when = r.runningSince ? `${durationText(now - Date.parse(r.runningSince))} in` : ago(r.at, now);
  return (
    <li>
      <Link href={r.href} className="flex items-start gap-2.5 rounded-lg px-2.5 py-[9px] hover:bg-sunk/60 focus-visible:-outline-offset-2">
        <Icon aria-hidden className={`mt-px size-[15px] shrink-0 ${INK[r.actor]}`} strokeWidth={1.75} />
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          {!quiet && (
            <span className={`flex justify-between gap-2 text-xs font-medium ${INK[r.actor]}`}>
              {r.kicker}
              <span className="shrink-0 font-normal text-faint">{when}</span>
            </span>
          )}
          <span className={`text-[13px] leading-[1.35] ${quiet ? 'font-[450] text-dim' : 'font-medium text-ink'}`}>{r.title}</span>
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-dim">
            <span>
              {showProject ? `${r.project} ` : ''}
              {r.ref}
            </span>
            {r.risk && RISK[r.risk] && <Chip tone={riskChip(r.risk)}>{RISK[r.risk]}</Chip>}
            {quiet && (
              <span>
                <span className={r.actor === 'masna' ? 'text-masna' : undefined}>{r.kicker}</span> · {when}
              </span>
            )}
            {r.reason && <span className="min-w-0 break-words">{r.reason}</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}

function Group({ id, title, who, count, rows, empty, quiet = false, showProject, now }: { id: string; title: string; who: Actor; count: number; rows: InboxRow[]; empty: string; quiet?: boolean; showProject: boolean; now: number }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="flex items-center gap-2 px-2.5 pt-3 pb-[5px] text-xs font-medium text-dim">
        <span aria-hidden className={`size-[7px] rounded-full ${DOT[who]}`} />
        {title}
        <span className="mono font-normal text-faint">{count}</span>
      </h2>
      {rows.length === 0 ? (
        <p className="px-2.5 pt-1 pb-2 text-[13px] text-faint">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-px">
          {rows.map((r) => (
            <Row key={r.key} r={r} quiet={quiet} showProject={showProject} now={now} />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * `needsYou` is the one count of what waits for you (needsYouTotal), the same number the header
 * pill and the sidebar badge show; the rows under it come from the same marks of the engine.
 */
export function InboxList({ inbox, needsYou, showProject, now, doneLimit }: { inbox: Inbox; needsYou: number; showProject: boolean; now: number; /** Show only this many finished rows, and say how many more there are. */ doneLimit?: number }) {
  const done = doneLimit === undefined ? inbox.done : inbox.done.slice(0, doneLimit);
  const more = inbox.done.length - done.length;
  return (
    <div className="flex flex-col gap-1.5">
      <Group id="inbox-needs" title="Needs you" who="you" count={needsYou} rows={inbox.needs} empty="Nothing waits for you." showProject={showProject} now={now} />
      <Group id="inbox-working" title="Agents are working" who="agent" count={inbox.working.length} rows={inbox.working} empty="No agent is working right now." showProject={showProject} now={now} />
      {inbox.done.length > 0 && (
        <Group id="inbox-done" title="Done in the last 7 days" who="ok" count={inbox.done.length} rows={done} empty="" quiet showProject={showProject} now={now} />
      )}
      {more > 0 && <p className="px-2.5 pl-[35px] text-xs text-faint">And {more} more. Each project’s Inbox lists them all.</p>}
    </div>
  );
}
