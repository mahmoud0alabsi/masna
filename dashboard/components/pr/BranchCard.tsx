'use client';

// The "After merge" card under the merge box: what happens to the PR's branch once it merges. While the
// PR is open you choose for this PR only (use the project default, keep, or delete); the project
// default itself changes only in Settings. After the merge it shows what happened, with Restore (Masna
// puts the branch back at its last commit), or Delete branch for a kept, restored or closed PR's branch.

import { Check, GitBranch, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import type { BranchView } from '@api/types.ts';
import { Spinner } from '../LoadingLine';
import { postAction } from '../../lib/api';
import { shortName } from '../../lib/prStatus';
import { useSession } from '../LiveProvider';
import { Chip } from '../Chip';

const SMALL = 'inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-[7px] px-2.5 text-[12.5px] font-medium ring-1 ring-line-2 ring-inset hover:bg-panel disabled:opacity-50';
const PILL = { del: 'bad', keep: 'masna', done: 'ok', warn: 'you', idle: 'neutral' } as const;
type Choice = 'follow' | 'keep' | 'delete';
const CHOICES: { v: Choice; label: string }[] = [
  { v: 'follow', label: 'Use default' },
  { v: 'keep', label: 'Keep' },
  { v: 'delete', label: 'Delete' },
];

const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

/** The pill and the line under the branch name, for each state. */
function stateOf(b: BranchView, open: boolean): { pill: keyof typeof PILL; title: string; sub: string } {
  if (b.fromFork) return { pill: 'idle', title: 'Left alone', sub: 'The branch is in a fork, so Masna never touches it.' };
  if (open) return b.willDelete ? { pill: 'del', title: 'Will be deleted', sub: '' } : { pill: 'keep', title: 'Will be kept', sub: '' };
  const r = b.result;
  if (r?.status === 'deleted') return { pill: 'done', title: 'Branch deleted', sub: r.retargeted?.length ? `Moved ${r.retargeted.map((n) => `#${n}`).join(', ')} onto its base first.` : 'Deleted after the merge.' };
  if (r?.status === 'restored') return { pill: 'keep', title: 'Branch restored', sub: `Restored${r.by && r.by !== 'masna' ? ` by ${shortName(r.by)}` : ''} at ${r.sha?.slice(0, 7) ?? 'its last commit'}.` };
  if (r?.status === 'gone') return { pill: 'done', title: 'Already deleted', sub: 'It was gone when Masna looked.' };
  if (r?.status === 'failed') return { pill: 'warn', title: 'Not deleted', sub: `${cap(r.reason ?? 'GitHub refused')}.` };
  if (r) return { pill: 'warn', title: 'Branch kept', sub: `${cap(r.reason ?? '')}.` };
  return { pill: 'keep', title: 'Branch kept', sub: b.choice === 'keep' ? 'You chose to keep it for this PR.' : 'The project keeps branches after merge.' };
}

export function BranchCard({ project, pr, open, b, gh, onDone }: { project: string; pr: number; open: boolean; b: BranchView; gh: string | null; onDone?: () => void }) {
  const { session } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Unknown only when GitHub could not be asked: the card still works, without the name.
  const name = b.name ?? b.result?.branch ?? null;
  const can = b.canChange && Boolean(session);
  const s = stateOf(b, open);
  const def = b.projectDeletes ? 'delete' : 'keep';
  const settings = `/p/${encodeURIComponent(project)}/settings#cfg-delete-branch`;

  const act = async (path: string, body: object = {}) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction(`/api/projects/${encodeURIComponent(project)}/prs/${pr}/${path}`, body, session.csrf);
    setBusy(false);
    // A 409 on Delete branch means Masna kept it and recorded why: the card shows the reason after the reload.
    setError(r.ok || (r.status === 409 && path === 'branch/delete') ? null : (r.error ?? 'Masna refused.'));
    onDone?.();
  };

  const r = b.result;
  const after =
    r?.status === 'deleted' && r.sha ? (
      can ? (
        <button type="button" disabled={busy} onClick={() => void act('branch/restore')} className={SMALL} title={`Put ${r.branch} back at ${r.sha.slice(0, 7)}`}>
          {busy ? <Spinner /> : <Undo2 aria-hidden className="size-3.5" />} {busy ? 'Restoring…' : 'Restore'}
        </button>
      ) : null
    ) : can && !b.fromFork && r?.status !== 'gone' && r?.status !== 'deleted' && !r?.final ? (
      <button type="button" disabled={busy} onClick={() => void act('branch/delete')} className={`${SMALL} text-bad`}>
        {busy ? <Spinner /> : <Trash2 aria-hidden className="size-3.5" />} {busy ? 'Deleting…' : 'Delete branch'}
      </button>
    ) : null;

  return (
    <section aria-labelledby="branch-h" className="flex flex-col gap-3 rounded-xl bg-sunk p-4 ring-1 ring-line ring-inset">
      <div className="flex items-center justify-between gap-2">
        <h3 id="branch-h" className="flex items-center gap-2 text-[13px] font-[550]">
          <GitBranch aria-hidden className="size-[15px] text-dim" strokeWidth={1.75} /> After merge
        </h3>
        <Chip tone={PILL[s.pill]}>{s.title}</Chip>
      </div>
      {name && (
        <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 self-start rounded-sm bg-panel px-2 py-0.5 font-mono text-xs text-ink ring-1 ring-line ring-inset" title={name}>
          <GitBranch aria-hidden className="size-3.5 shrink-0 text-dim" />
          <span className="truncate">{name}</span>
        </span>
      )}
      {open && !b.fromFork ? (
        <div className="flex flex-col gap-1.5">
          {can ? (
            <>
              <span className="text-xs font-medium text-dim">For this PR only</span>
              <div role="radiogroup" aria-label="Branch after merge, for this PR only" className="grid max-w-sm grid-cols-3 overflow-hidden rounded-md text-xs ring-1 ring-line-2 ring-inset">
                {CHOICES.map((o, i) => {
                  const on = (b.choice ?? 'follow') === o.v;
                  return (
                    <button
                      key={o.v}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={busy || b.locked}
                      onClick={() => !on && void act('branch', { choice: o.v })}
                      className={`inline-flex items-center justify-center gap-1 whitespace-nowrap px-2 py-1.5 disabled:opacity-60 ${b.locked ? 'disabled:cursor-not-allowed' : ''} ${i ? 'border-l border-line' : ''} ${on ? 'bg-panel font-medium text-ink' : `text-dim ${b.locked ? '' : 'hover:text-ink'}`}`}
                    >
                      {on && <Check aria-hidden className="size-3" />}
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}
          {b.locked ? (
            <p className="text-xs text-dim">Locked: you approved this PR and it is merging.</p>
          ) : (
            <p className="text-xs text-dim">
              {b.choice ? `Overrides the project default (${def} branches) for this PR.` : `Project default: ${def} branches after merge.`}{' '}
              <a href={settings} className="font-medium text-masna underline underline-offset-2 hover:opacity-80">
                Change the default
              </a>
            </p>
          )}
        </div>
      ) : (
        (s.sub || after) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1 basis-40 text-xs text-dim [overflow-wrap:anywhere]">{s.sub}</span>
            {after}
          </div>
        )
      )}
      {error && <p className="text-xs text-bad">{error}</p>}
    </section>
  );
}
