'use client';

import { Check, Loader2, X } from 'lucide-react';
import { useState } from 'react';
import { postAction } from '../../lib/api';
import { useSession } from '../LiveProvider';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';

export interface ApproveItem {
  pr: number;
  title: string;
  headSha: string;
  risk: string;
  /** What happens to the branch after the merge, such as "Branch feature will be deleted after merge." */
  branch?: string;
}

type Result = { state: 'sending' } | { state: 'ok' } | { state: 'refused'; why: string };

/**
 * Confirms, then approves each PR at the commit the person saw. The factory merges each one
 * itself, after checking it again; this dialog only reports what it accepted.
 */
export function ApproveMergeDialog({ project, items, open, onOpenChange, onDone }: { project: string; items: ApproveItem[]; open: boolean; onOpenChange: (o: boolean) => void; onDone?: (accepted: number[]) => void }) {
  const { session } = useSession();
  const [results, setResults] = useState<Record<number, Result>>({});
  const started = Object.keys(results).length > 0;
  const busy = Object.values(results).some((r) => r.state === 'sending');
  const n = items.length;

  const run = async () => {
    if (!session) return;
    const accepted: number[] = [];
    for (const it of items) {
      setResults((r) => ({ ...r, [it.pr]: { state: 'sending' } }));
      const res = await postAction(`/api/projects/${encodeURIComponent(project)}/prs/${it.pr}/merge`, { headSha: it.headSha }, session.csrf);
      if (res.ok) accepted.push(it.pr);
      setResults((r) => ({ ...r, [it.pr]: res.ok ? { state: 'ok' } : { state: 'refused', why: res.error ?? 'The factory refused.' } }));
    }
    onDone?.(accepted);
  };

  const close = (o: boolean) => {
    if (busy) return;
    if (!o) setResults({});
    onOpenChange(o);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogTitle>{n === 1 ? `Approve and merge #${items[0].pr}?` : `Approve and merge ${n} pull requests?`}</DialogTitle>
        <DialogDescription>
          {n === 1 ? 'You approve it at the commit you looked at, and the factory merges it into the default branch.' : 'You approve each one at the commit you looked at, and the factory merges them into the default branch.'} It won&apos;t merge a PR that gets a new commit or whose CI stops passing. A merge can only be undone with a revert.
        </DialogDescription>
        <ul className="flex max-h-72 flex-col divide-y divide-line overflow-y-auto rounded-md border border-line">
          {items.map((it) => {
            const r = results[it.pr];
            return (
              <li key={it.pr} className="flex items-start gap-3 px-3 py-2 text-sm">
                <span className="mt-0.5 w-4 shrink-0">
                  {r?.state === 'sending' && <Loader2 aria-label="Sending" className="size-4 animate-spin text-dim" />}
                  {r?.state === 'ok' && <Check aria-label="Approved" className="size-4 text-st-done" />}
                  {r?.state === 'refused' && <X aria-label="Not merged" className="size-4 text-st-stuck" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{it.title}</span>
                  <span className="text-xs text-dim">
                    #{it.pr} · {it.risk} risk · commit <span className="code">{it.headSha.slice(0, 7)}</span>
                  </span>
                  {it.branch && <span className="text-xs text-dim">{it.branch}</span>}
                  {r?.state === 'ok' && <span className="text-xs text-st-done">Approved. The factory is merging it.</span>}
                  {r?.state === 'refused' && <span className="text-xs text-st-stuck">{r.why}</span>}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-end gap-2">
          {started && !busy ? (
            <button type="button" onClick={() => close(false)} className="rounded-md bg-ink px-3 py-1.5 text-sm font-semibold text-bg hover:opacity-90">
              Done
            </button>
          ) : (
            <>
              <button type="button" disabled={busy} onClick={() => close(false)} className="rounded-md border border-line bg-panel px-3 py-1.5 text-sm font-medium hover:bg-raise disabled:opacity-50">
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={run} className="rounded-md bg-amber px-3 py-1.5 text-sm font-semibold text-on-accent hover:opacity-90 disabled:opacity-60">
                {busy ? 'Approving…' : n === 1 ? 'Approve and merge' : `Approve and merge ${n}`}
              </button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
