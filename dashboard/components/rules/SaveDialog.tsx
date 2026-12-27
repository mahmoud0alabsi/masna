'use client';

// The change, line by line, before it becomes a pull request.

import { GitPullRequest } from 'lucide-react';
import { useState } from 'react';
import { diffLines, hunks } from '../../lib/rulesPage';
import { SaveLabel } from '../Saving';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';

export function SaveDialog({ before, after, pr, what, busy, error, onSave, onClose }: { before: string; after: string; pr: number | null; what: string; busy: boolean; error: string | null; onSave: (title: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState(what);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto text-[13px] sm:max-w-2xl">
        <DialogTitle className="font-display text-[17px] font-medium">{pr ? `Add to pull request #${pr}` : 'Open a pull request'}</DialogTitle>
        <DialogDescription className="text-dim">The new version applies when you merge it. Until then the one on the default branch is in force.</DialogDescription>
        <div className="code max-h-[45vh] overflow-auto rounded-lg bg-sunk py-2 text-xs leading-[20px] ring-1 ring-line ring-inset" tabIndex={0} aria-label="What changes">
          <div>
            {hunks(diffLines(before, after)).map((l, i) =>
              l ? (
                <div key={i} className={`flex pr-4 ${l.kind === '+' ? 'bg-ok-bg' : l.kind === '-' ? 'bg-bad-bg' : ''}`}>
                  <span className="w-10 shrink-0 pr-2 text-right text-faint select-none">{l.line}</span>
                  <span className="w-4 shrink-0 text-dim">{l.kind}</span>
                  <span className="min-w-0 break-words whitespace-pre-wrap">{l.text}</span>
                </div>
              ) : (
                <div key={i} aria-hidden className="pl-10 text-faint">
                  ⋯
                </div>
              ),
            )}
          </div>
        </div>
        {!pr && (
          <label className="flex flex-col gap-1.5 font-medium">
            Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="h-[30px] rounded-md bg-sunk px-2.5 font-normal ring-1 ring-line-2 ring-inset" />
          </label>
        )}
        {error && (
          <p role="alert" className="text-bad">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Back to editing
          </Button>
          <Button size="sm" onClick={() => onSave(title)} disabled={busy || before === after}>
            <GitPullRequest aria-hidden />
            <SaveLabel busy={busy} idle={pr ? 'Add to the pull request' : 'Open pull request'} />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
