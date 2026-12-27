'use client';

// A file shown or edited with line numbers. Editing is a plain textarea laid over the coloured
// copy of its own text, so the two always line up: no wrapping, one font, one line height.

import type { KeyboardEvent, ReactNode } from 'react';

function colour(line: string, yaml: boolean): ReactNode {
  if (!yaml) return /^#{1,6} /.test(line) ? <span className="text-masna">{line}</span> : line;
  if (line.trim().startsWith('#')) return <span className="text-faint">{line}</span>;
  const m = /^(\s*(?:- )?)([\w-]+)(:)(\s.*|)$/.exec(line);
  return m ? (
    <>
      {m[1]}
      <span className="text-masna">{m[2]}</span>
      <span className="text-dim">{m[3]}</span>
      {m[4]}
    </>
  ) : (
    line
  );
}

const TEXT = 'code m-0 text-[12.5px] leading-[20px] whitespace-pre [tab-size:2]';

export function CodeEditor({ value, onChange, yaml, changed, bad, label }: { value: string; onChange?: (v: string) => void; yaml?: boolean; changed?: Set<number>; bad?: number | null; label: string }) {
  const lines = value.split('\n');

  // Enter keeps the indent of the line it leaves.
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
    const t = e.currentTarget;
    const start = value.lastIndexOf('\n', t.selectionStart - 1) + 1;
    const indent = /^ */.exec(value.slice(start, t.selectionStart))![0];
    if (!indent) return;
    e.preventDefault();
    // Typed through the browser, so undo still works.
    document.execCommand('insertText', false, `\n${indent}`);
  };

  return (
    <div className="flex rounded-xl bg-sunk py-2.5 shadow-[inset_0_0_0_1px_var(--line)]">
      <div aria-hidden className={`${TEXT} shrink-0 pr-3 text-right select-none`}>
        {lines.map((_, i) => (
          <div key={i} className={`w-11 ${bad === i + 1 ? 'bg-bad-bg text-bad' : changed?.has(i + 1) ? 'bg-ok-bg text-faint' : 'text-faint'}`}>
            {i + 1}
          </div>
        ))}
      </div>
      <div className="min-w-0 flex-1 overflow-x-auto">
        <div className="relative w-max min-w-full pr-6">
          <pre aria-hidden={onChange ? true : undefined} className={TEXT}>
            {lines.map((l, i) => (
              <div key={i} className={bad === i + 1 ? 'bg-bad-bg' : changed?.has(i + 1) ? 'bg-ok-bg' : ''}>
                {l ? colour(l, Boolean(yaml)) : ' '}
              </div>
            ))}
          </pre>
          {onChange && (
            <textarea
              aria-label={label}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={keys}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              wrap="off"
              className={`${TEXT} absolute inset-0 size-full resize-none overflow-hidden border-0 bg-transparent p-0 text-transparent caret-ink outline-none`}
            />
          )}
        </div>
      </div>
    </div>
  );
}
