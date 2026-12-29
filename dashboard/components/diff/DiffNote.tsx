// A reviewer's finding, shown in the diff under the line it is about: who raised it and who
// agreed, then the finding itself. `actions` puts buttons under it (the same ones the findings
// list has); without it the note is only read.

import { Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { noteHeading } from '../../lib/diff';
import { severityLabel, type FindingRow } from '../../lib/findings';
import { InlineMarkdown } from '../Markdown';
import { ProblemFix } from '../task/ProblemFix';

export function DiffNote({ finding, actions, where, className = '' }: {
  finding: FindingRow;
  /** What can be done about the finding, drawn under its text. */
  actions?: (finding: FindingRow) => ReactNode;
  /** Said when the note cannot sit under its line: "Lines 95 to 108, not in this diff". */
  where?: string | null;
  className?: string;
}) {
  const f = finding;
  const acts = actions?.(f);
  return (
    <aside aria-label="Reviewer note" className={`flex max-w-[640px] gap-2.5 rounded-[10px] bg-sunk px-[13px] py-[11px] font-sans text-[13.5px] whitespace-normal shadow-[inset_0_0_0_1px_var(--line-2),0_12px_28px_-16px_rgba(0,0,0,.7)] ${className}`}>
      <span aria-hidden className="grid size-[22px] shrink-0 place-items-center rounded-full bg-agent-bg text-agent">
        <Sparkles className="size-3" strokeWidth={1.75} />
      </span>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="text-[12.5px] font-semibold">
          {noteHeading(f.who)}
          <span className={`ml-2 font-medium ${f.severity === 'Blocking' ? 'text-bad' : 'text-you'}`}>{severityLabel(f)}</span>
          {where && <span className="ml-2 font-normal text-dim">{where}</span>}
        </p>
        <p className={`mt-0.5 ${f.problem ? 'font-medium' : ''}`}>
          <InlineMarkdown text={f.rest ? `${f.title} ${f.rest}` : f.title} />
        </p>
        {f.problem && <ProblemFix problem={f.problem} fix={f.fix} />}
        {f.challenge && <p className="mt-1 text-[12.5px] text-dim">Challenger: {f.challenge}</p>}
        {acts && <div className="mt-2.5 flex flex-wrap items-center gap-2">{acts}</div>}
      </div>
    </aside>
  );
}
