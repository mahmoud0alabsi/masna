'use client';

import type { TaskDetail } from '@api/types.ts';
import { ago } from '../../lib/format';
import { keepLines } from '../../lib/plan';
import { externalLabel, safeHttp } from '../../lib/words';
import { Markdown } from '../Markdown';
import { CARD } from './parts';

export function RequestTab({ t, now }: { t: TaskDetail['task']; now: number }) {
  const linear = safeHttp(t.linearUrl);
  const from = t.source === 'linear' ? 'Linear' : t.source === 'github' ? 'the GitHub board' : t.source === 'pr' ? 'your pull request' : 'the dashboard';
  // A dashboard task has a card too once it is on the board, so the link's name follows the counterpart, not the source.
  const open = externalLabel(t)?.startsWith('GitHub') ? 'Open on GitHub' : 'Open in Linear';
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12.5px] text-dim">
        From {from} {(t.source === 'linear' || t.source === 'github') && t.linearKey && <b className="text-ink">{t.linearKey}</b>} · added <time dateTime={t.createdAt} title={new Date(t.createdAt).toLocaleString()}>{ago(t.createdAt, now)}</time>
        {linear && (
          <>
            {' · '}
            <a href={linear} target="_blank" rel="noreferrer" className="text-st-working underline underline-offset-2">
              {open}
            </a>
          </>
        )}
      </p>
      <section aria-labelledby="req-h" className={`px-3.5 py-3 ${CARD}`}>
        <h3 id="req-h" className="text-[13px] font-semibold">{t.title}</h3>
        {t.body.trim() ? <Markdown text={keepLines(t.body.trim())} /> : <p className="mt-2 text-sm text-dim">(no description)</p>}
      </section>
      {t.reviseNotes && t.state !== 'plan_review' && (
        <section aria-label="Last change request" className={`px-3.5 py-3 ${CARD}`}>
          <h3 className="text-[13px] font-semibold">Last change you asked for</h3>
          <Markdown text={keepLines(t.reviseNotes)} />
        </section>
      )}
    </div>
  );
}
