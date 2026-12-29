'use client';

// What Masna learned lately: each note already applies and can be undone, except one that came out
// of another person's comment, which waits for your yes. Shown in the Inbox and on the Workflow page.

import { useState } from 'react';
import type { MemoryChangeView, MemoryView } from '@api/types.ts';
import { postAction, refusalText } from '../../lib/api';
import { useSession } from '../LiveProvider';
import { useApi } from '../useApi';
import { InlineMarkdown } from '../Markdown';
import { Button } from '../ui/button';

const HEAD: Record<MemoryChangeView['kind'], string> = { add: 'New note', update: 'Changed note', remove: 'Removed note' };

export function MemoryNotes({ project, className = '' }: { project: string; className?: string }) {
  const url = `/api/projects/${encodeURIComponent(project)}/memory`;
  const { data } = useApi<MemoryView>(url, { project });
  const { session } = useSession();
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const changes = (data?.changes ?? []).filter((c) => !answered.has(c.id));
  if (!changes.length) return null;
  const waiting = changes.filter((c) => c.waiting).length;

  const act = async (id: string, action: 'undo' | 'keep' | 'add' | 'dismiss') => {
    if (!session) return;
    const r = await postAction(url, { change: id, action }, session.csrf);
    if (r.ok) setAnswered((s) => new Set(s).add(id));
    setError(r.ok ? null : refusalText(r));
  };

  return (
    // Folded away unless something waits for your yes, so it never pushes the tasks far down.
    <details key={waiting ? 'waiting' : 'quiet'} open={waiting > 0} aria-label="What Masna learned" className={`shrink-0 rounded-lg bg-sunk px-3 py-2 text-[12.5px] ${className}`}>
      <summary className="cursor-pointer font-medium text-ink">
        What Masna learned <span className="font-normal text-faint">{waiting ? `${waiting} waiting for you` : changes.length}</span>
      </summary>
      <ul>
        {changes.map((c) => (
          <li key={c.id} className="mt-2 border-t border-line pt-2">
            <p className="text-faint">
              {HEAD[c.kind]}
              {c.waiting ? ', waits for you' : ''}
              {c.by ? (c.by === 'unknown' ? ', from an earlier comment' : `, after @${c.by}’s comment`) : c.source ? `, ${c.source}` : ''}
            </p>
            <p className="[overflow-wrap:anywhere] text-ink">
              <InlineMarkdown text={c.text} />
            </p>
            {c.was && <p className="[overflow-wrap:anywhere] text-faint line-through">{c.was}</p>}
            <div className="mt-1 flex gap-2">
              {c.waiting ? (
                <>
                  <Button type="button" size="sm" onClick={() => void act(c.id, 'add')}>
                    {c.kind === 'remove' ? 'Remove it' : 'Add note'}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void act(c.id, 'dismiss')}>
                    Dismiss
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void act(c.id, 'undo')}>
                    Undo
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void act(c.id, 'keep')}>
                    OK
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-1.5 text-bad">
          {error}
        </p>
      )}
    </details>
  );
}
