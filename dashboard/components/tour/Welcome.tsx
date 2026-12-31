'use client';

// A first launch, before setup: what Masna is in two lines, and a look at it at work before
// anything is installed or connected.

import { useEffect, useState } from 'react';
import { enterExample, hasExample } from '../../lib/exampleMode';
import { MasnaLogo } from '../MasnaMark';
import { Button } from '../ui/button';
import { Skyline } from './Skyline';

export function Welcome({ onSetUp }: { onSetUp: () => void }) {
  const [example, setExample] = useState<boolean | null>(null);
  useEffect(() => void hasExample().then(setExample), []);
  const button = 'h-12 rounded-full px-7 text-[15px]';
  return (
    <main className="relative flex min-h-screen flex-col items-center overflow-hidden bg-(--sky-bg) px-6 pt-[12vh] pb-[30vh] text-center">
      <div aria-hidden className="win-drag fixed inset-x-0 top-0 hidden h-[52px] mactop:block" />
      <Skyline />
      <div className="relative flex flex-col items-center">
        <MasnaLogo className="h-8 w-auto" />
        <h1 className="mt-11 font-display text-[clamp(34px,5.4vw,70px)] leading-[1.05] font-semibold tracking-[-0.045em] text-balance">
          You write the task.
          <br />
          Agents build it.
        </h1>
        <p className="mt-5 max-w-[60ch] text-[clamp(15px,1.5vw,19px)] text-balance text-dim">Planned, tested and reviewed on your computer. You approve what matters.</p>
        {/* Held open while it is found out whether there is an example, so nothing jumps. */}
        <div className="mt-9 flex min-h-12 flex-wrap items-center justify-center gap-3">
          {example !== null && (
            <>
              {example && (
                <Button type="button" autoFocus className={button} onClick={enterExample}>
                  Show me an example
                </Button>
              )}
              <Button type="button" variant={example ? 'outline' : 'default'} className={button} onClick={onSetUp}>
                Set up my repo
              </Button>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
