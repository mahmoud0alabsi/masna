'use client';

// The Review tab: what a person looks at and decides. It opens with the box that says why the
// task needs them, or what happened to it, with how the gate decided folded under it, then what
// to read of the change, and what the reviewers found (worth a look first, the settled ones
// folded): beside the rest where the screen is wide, under it where it is not. A stuck task also says what still fails. The evidence behind it all (tests, pictures, the plan's steps) is on the Proof
// tab; anything bad in it is said in the box here, with the way there. The button that approves
// is on the action bar, not here.

import type { DiffView, PrDetail, TaskDetail } from '@api/types.ts';
import { CircleAlert } from 'lucide-react';
import { readingNote } from '../../lib/diff';
import { proofProblems } from '../../lib/proof';
import { reviewWhy, stillFailing, stuckHelp } from '../../lib/taskHead';
import { plural } from '../../lib/words';
import { Findings } from './Findings';
import { GateDecision } from './GateDecision';
import { TestsFirst } from './TestsFirst';
import { WhatToRead, WhatToReadNote } from './WhatToRead';
import { WhyBox } from './WhyBox';
import { Split } from '../ui/split';

const H = 'text-[13px] font-[550]';

/** A stuck task: the tests its last run names as failing, and what usually gets it going again. */
function Stuck({ d }: { d: TaskDetail }) {
  const failing = stillFailing(d.runs);
  const help = stuckHelp(d.task);
  return (
    <>
      {failing.length > 0 && (
        <section aria-labelledby="failing-h">
          <h3 id="failing-h" className={`mb-2 ${H}`}>
            Still failing
          </h3>
          <ul className="overflow-hidden rounded-[10px] bg-panel ring-1 ring-line ring-inset">
            {failing.map((f, i) => (
              <li key={i} className={`flex items-start gap-2.5 px-3 py-[9px] text-[13px] ${i ? 'border-t border-line' : ''}`}>
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-faint" />
                {f.file && <span className="font-mono text-[12.5px] whitespace-nowrap text-dim">{f.file}</span>}
                <span className="min-w-0 flex-1 text-dim [overflow-wrap:anywhere]">{f.name}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {help && (
        <section aria-labelledby="helps-h">
          <h3 id="helps-h" className={`mb-2 ${H}`}>
            What usually helps
          </h3>
          <p className="max-w-[62ch] text-[13px]">{help}</p>
        </section>
      )}
    </>
  );
}

export function ReviewTab({ d, pr, prError, now, ruleHref, diff, diffError, gh, onOpenFile, onProof }: {
  d: TaskDetail;
  /** The task's pull request in full, once it is read: the box quotes the gate from it. */
  pr: PrDetail | null;
  /** Why the pull request could not be read, when it could not. */
  prError: string | null;
  now: number;
  ruleHref: string;
  /** The pull request's files and how they split into what to read, once read. */
  diff: DiffView | null;
  /** Why the diff could not be loaded, when it could not. */
  diffError: string | null;
  /** The pull request on GitHub. */
  gh: string | null;
  /** Opens a file in the Changes tab, or the tab itself. */
  onOpenFile: (path?: string) => void;
  /** Opens the Proof tab, when the task has one. */
  onProof?: () => void;
}) {
  const t = d.task;
  const reviewed = d.history.some((s) => s.part === 'review' && s.kind !== 'now');
  const note = readingNote({ hasPr: Boolean(d.pr), diff, error: diffError });
  const read = (
    <div className="flex flex-col gap-6">
      <div data-tour="why">
        <WhyBox why={reviewWhy(d, pr)} ruleHref={ruleHref} problems={proofProblems(d)} onProof={onProof} />
      </div>
      <GateDecision d={d} pr={pr} prError={prError} now={now} />
      {note ? (
        <WhatToReadNote text={note.text} loading={note.loading} gh={gh} />
      ) : (
        diff && (
          <div data-tour="what-to-read">
            <WhatToRead diff={diff} onOpen={onOpenFile} />
          </div>
        )
      )}
      {t.state === 'stuck' && <Stuck d={d} />}
      {t.state === 'test_review' && <TestsFirst d={d} />}
    </div>
  );
  if (t.findings.length === 0 && !reviewed) return read;
  return (
    <Split id="review" look="half" initial={45} label="Width of the findings" side={
      <Findings findings={t.findings} history={d.findingRounds} repo={d.project?.repo} commit={d.proof?.commit ?? d.decision?.headSha} rounds={t.fixRounds > 0 ? plural(t.fixRounds, 'fix round') : undefined} task={t.id} state={t.state} asks={d.asks} />
    }>
      {read}
    </Split>
  );
}
