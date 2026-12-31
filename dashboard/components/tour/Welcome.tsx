'use client';

// A first launch, before setup: what Masna is in two sentences, and a look at it at work before
// anything is installed or connected.

import { useEffect, useState } from 'react';
import { enterExample, hasExample } from '../../lib/exampleMode';
import { MasnaLogo } from '../MasnaMark';
import { Button } from '../ui/button';

export function Welcome({ onSetUp }: { onSetUp: () => void }) {
  const [example, setExample] = useState<boolean | null>(null);
  useEffect(() => void hasExample().then(setExample), []);
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 px-6 py-16 text-center">
      <div aria-hidden className="win-drag fixed inset-x-0 top-0 hidden h-[52px] mactop:block" />
      <MasnaLogo className="h-7 w-auto" />
      <h1 className="font-display text-[30px] leading-[1.1] font-medium tracking-[-0.035em] text-balance">Welcome to Masna</h1>
      <p className="max-w-[46ch] text-[15px] text-dim">
        You write a task. Agents plan it, build it, test it and review it on this computer, and your rules decide what you still check.
      </p>
      {example !== null && (
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {example && (
            <Button type="button" autoFocus onClick={enterExample}>
              Show me an example
            </Button>
          )}
          <Button type="button" variant={example ? 'outline' : 'default'} onClick={onSetUp}>
            Set up my repo
          </Button>
        </div>
      )}
      {example && <p className="text-xs text-faint">The example takes about two minutes and needs no accounts.</p>}
    </main>
  );
}
