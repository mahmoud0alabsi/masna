'use client';
import ReactMarkdown, { type Components } from 'react-markdown';
import { markdownOptions, safeComponents } from '../lib/markdown';

const C: Components = {
  h1: ({ node: _n, ...p }) => <h3 className="mt-5 mb-2 text-base font-semibold text-ink first:mt-0" {...p} />,
  h2: ({ node: _n, ...p }) => <h3 className="mt-5 mb-2 text-base font-semibold text-ink first:mt-0" {...p} />,
  h3: ({ node: _n, ...p }) => <h4 className="mt-4 mb-1.5 text-sm font-semibold text-ink first:mt-0" {...p} />,
  h4: ({ node: _n, ...p }) => <h5 className="mt-3 mb-1 text-sm font-medium text-ink" {...p} />,
  p: ({ node: _n, ...p }) => <p className="my-2 leading-relaxed" {...p} />,
  ul: ({ node: _n, ...p }) => <ul className="my-2 list-disc space-y-1 pl-5" {...p} />,
  ol: ({ node: _n, ...p }) => <ol className="my-2 list-decimal space-y-1 pl-5" {...p} />,
  a: ({ node: _n, href, ...p }) =>
    href ? <a href={href} target="_blank" rel="noreferrer" className="text-st-working underline underline-offset-2" {...p} /> : <span {...p} />,
  code: ({ node: _n, className, ...p }) => <code className={`code rounded bg-raise px-1 py-0.5 text-[0.85em] ${className ?? ''}`} {...p} />,
  pre: ({ node: _n, ...p }) => <pre className="my-3 overflow-x-auto rounded-md border border-line bg-bg p-3 text-xs [&_code]:bg-transparent [&_code]:p-0" {...p} />,
  blockquote: ({ node: _n, ...p }) => <blockquote className="my-2 border-l-2 border-line pl-3 text-dim" {...p} />,
  table: ({ node: _n, ...p }) => (
    <div className="my-3 overflow-x-auto">
      <table className="w-full border-collapse text-xs" {...p} />
    </div>
  ),
  th: ({ node: _n, ...p }) => <th className="border border-line px-2 py-1 text-left font-medium" {...p} />,
  td: ({ node: _n, ...p }) => <td className="border border-line px-2 py-1 align-top" {...p} />,
  hr: () => <hr className="my-4 border-line" />,
};

/** Agent-written markdown, shown without raw HTML or unsafe links. */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="text-sm text-ink">
      <ReactMarkdown {...markdownOptions} components={{ ...C, ...safeComponents }}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** One line of agent-written markdown (code, bold) inside other text. */
export function InlineMarkdown({ text }: { text: string }) {
  return (
    <ReactMarkdown {...markdownOptions} components={{ ...C, ...safeComponents, p: ({ node: _n, ...p }) => <span {...p} /> }} allowedElements={['p', 'code', 'strong', 'em', 'a', 'del']} unwrapDisallowed>
      {text}
    </ReactMarkdown>
  );
}
