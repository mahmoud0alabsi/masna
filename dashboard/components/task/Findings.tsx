'use client';

// What the reviewer and the challenger found: what is worth a look first, each as one sentence
// with who raised it and who agreed; what was minor and settled folds away under it. The split is
// decided in lib/findings.ts.

import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { findingLink, type FindingList, type FindingRow } from '../../lib/findings';
import { InlineMarkdown } from '../Markdown';
import { Button } from '../ui/button';

function Row({ f, href }: { f: FindingRow; href: string | null }) {
  const blocking = f.severity === 'Blocking';
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 border-t border-line py-[11px] sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span className={`mt-px inline-flex h-5 items-center rounded-sm px-[7px] text-[11.5px] font-medium ${blocking ? 'bg-bad-bg text-bad' : 'bg-you-bg text-you'}`}>{f.severity}</span>
      <div className="min-w-0 text-[13px] [overflow-wrap:anywhere]">
        <p className="font-medium">
          <InlineMarkdown text={f.title} />
        </p>
        {f.rest && (
          <p className="mt-0.5 line-clamp-3 text-dim" title={f.rest}>
            <InlineMarkdown text={f.rest} />
          </p>
        )}
        <p className="mt-0.5 text-[12.5px] text-dim">
          {f.who} {f.where && <span className="code text-xs">{f.where}</span>}
        </p>
        {f.challenge && <p className="mt-0.5 text-[12.5px] text-dim">Challenger: {f.challenge}</p>}
      </div>
      {href && (
        <Button asChild variant="outline" size="sm" className="col-start-2 justify-self-start sm:col-start-3">
          <a href={href} target="_blank" rel="noreferrer">
            Show in code
            <ArrowUpRight aria-hidden className="size-3.5" />
          </a>
        </Button>
      )}
    </li>
  );
}

export function Findings({ list, repo, commit, rounds }: { list: FindingList; repo?: string | null; commit?: string | null; /** Fix rounds the task used, when any. */ rounds?: string }) {
  const href = (f: FindingRow) => findingLink(repo, commit, f);
  return (
    <section id="findings" aria-labelledby="findings-h" className="scroll-mt-24">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="findings-h" className="text-[13px] font-[550]">
          What the reviewers found
        </h3>
        <span className="text-xs text-dim">
          {list.count}
          {rounds ? `, after ${rounds}` : ''}
        </span>
      </div>
      {list.look.length > 0 ? (
        <ul>
          {list.look.map((f, i) => (
            <Row key={i} f={f} href={href(f)} />
          ))}
        </ul>
      ) : (
        <p className="border-t border-line py-[11px] text-[13px] text-dim">{list.settled.length ? 'Nothing is left that is worth a look.' : 'The reviewers left no notes.'}</p>
      )}
      {list.settled.length > 0 && (
        <details className="group border-t border-line">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 py-2.5 text-[13px] text-dim hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
            {list.settled.length} minor and settled
          </summary>
          <ul>
            {list.settled.map((f, i) => (
              <Row key={i} f={f} href={href(f)} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
