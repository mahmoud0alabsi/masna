import { InlineMarkdown } from '../Markdown';

/** A finding's problem and its fix, each under its own label. */
export function ProblemFix({ problem, fix }: { problem: string; fix?: string }) {
  return (
    <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
      <dt className="text-[11.5px] leading-[1.9] font-medium text-faint">Problem</dt>
      <dd className="text-dim">
        <InlineMarkdown text={problem} />
      </dd>
      {fix && (
        <>
          <dt className="text-[11.5px] leading-[1.9] font-medium text-faint">Fix</dt>
          <dd>
            <InlineMarkdown text={fix} />
          </dd>
        </>
      )}
    </dl>
  );
}
