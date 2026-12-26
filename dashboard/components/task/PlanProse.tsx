'use client';

// Agent-written markdown set for reading: the plan's opening a size larger, its parts at 14px,
// and the request beside it smaller and dimmer. Same safety settings as every other markdown.

import ReactMarkdown, { type Components } from 'react-markdown';
import { markdownOptions, safeComponents } from '../../lib/markdown';

const C: Components = {
  h1: ({ node: _n, ...p }) => <h4 className="mt-4 mb-1 font-[550] text-ink first:mt-0" {...p} />,
  h2: ({ node: _n, ...p }) => <h4 className="mt-4 mb-1 font-[550] text-ink first:mt-0" {...p} />,
  h3: ({ node: _n, ...p }) => <h4 className="mt-4 mb-1 font-[550] text-ink first:mt-0" {...p} />,
  h4: ({ node: _n, ...p }) => <h5 className="mt-3 mb-1 font-medium text-ink first:mt-0" {...p} />,
  p: ({ node: _n, ...p }) => <p className="my-2 first:mt-0 last:mb-0" {...p} />,
  ul: ({ node: _n, ...p }) => <ul className="my-2 list-disc space-y-1.5 pl-[1.15em] marker:text-faint first:mt-0 last:mb-0 [li>&]:mt-1.5" {...p} />,
  ol: ({ node: _n, ...p }) => <ol className="my-2 list-decimal space-y-1.5 pl-[1.4em] marker:text-faint first:mt-0 last:mb-0 [li>&]:mt-1.5" {...p} />,
  li: ({ node: _n, ...p }) => <li className="pl-0.5" {...p} />,
  strong: ({ node: _n, ...p }) => <strong className="font-[550] text-ink" {...p} />,
  a: ({ node: _n, href, ...p }) =>
    href ? <a href={href} target="_blank" rel="noreferrer" className="text-masna underline underline-offset-2" {...p} /> : <span {...p} />,
  code: ({ node: _n, className, ...p }) => <code className={`code rounded-sm bg-sunk px-1 py-px text-[0.86em] ${className ?? ''}`} {...p} />,
  pre: ({ node: _n, ...p }) => <pre className="my-3 overflow-x-auto rounded-md bg-sunk p-3 text-xs leading-5 ring-1 ring-line ring-inset [&_code]:bg-transparent [&_code]:p-0" {...p} />,
  blockquote: ({ node: _n, ...p }) => <blockquote className="my-2 pl-3 text-dim shadow-[inset_1px_0_0_var(--line-2)]" {...p} />,
  table: ({ node: _n, ...p }) => (
    <div className="my-3 overflow-x-auto">
      <table className="w-full border-collapse text-xs" {...p} />
    </div>
  ),
  th: ({ node: _n, ...p }) => <th className="border border-line px-2 py-1 text-left font-medium" {...p} />,
  td: ({ node: _n, ...p }) => <td className="border border-line px-2 py-1 align-top" {...p} />,
  hr: () => <hr className="my-4 border-line" />,
};

const SIZE = {
  lead: 'text-base leading-[1.55] font-[450] tracking-[-0.011em] text-pretty text-ink',
  body: 'text-sm leading-[1.6] text-ink',
  small: 'text-[12.5px] leading-[1.55] text-dim',
} as const;

export function PlanProse({ text, size = 'body', className = '' }: { text: string; size?: keyof typeof SIZE; className?: string }) {
  return (
    <div className={`[overflow-wrap:anywhere] ${SIZE[size]} ${className}`}>
      <ReactMarkdown {...markdownOptions} components={{ ...C, ...safeComponents }}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
