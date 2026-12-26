'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

/** A terminal command with a button that copies it. */
export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-sunk py-0.5 pr-0.5 pl-2 ring-1 ring-line ring-inset">
      <code className="code truncate text-xs text-ink">{command}</code>
      <button type="button" onClick={copy} aria-label={copied ? 'Copied' : `Copy ${command}`} className="grid size-6 shrink-0 place-items-center rounded-sm text-dim hover:bg-line hover:text-ink">
        {copied ? <Check aria-hidden className="size-3.5 text-ok" /> : <Copy aria-hidden className="size-3.5" />}
      </button>
    </span>
  );
}
