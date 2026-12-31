'use client';

// Over the example project: a bar that says nothing here is real, and the tour's five stops, each
// pointing at its thing on the page. Nothing is covered or locked, so the person can look around.

import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { leavesExample, placeCard, STOPS, type Box } from '../../lib/example';
import { leaveExample, STEP_KEY } from '../../lib/exampleMode';
import { GET_STARTED, type Route } from '../../lib/route';
import { Button } from '../ui/button';

export function Tour({ route }: { route: Route | null }) {
  const router = useRouter();
  const [step, setStep] = useState<number | null>(null);
  const [open, setOpen] = useState(true);
  const [box, setBox] = useState<Box | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setStep(Math.min(STOPS.length - 1, Number(sessionStorage.getItem(STEP_KEY)) || 0));
  }, []);
  useEffect(() => {
    if (route && leavesExample(route)) leaveExample(location.pathname);
  }, [route]);

  const stop = step === null ? null : STOPS[step]!;
  const target = open ? stop?.target : undefined;
  // The page draws and scrolls on its own time, so the target is looked for again and again.
  useEffect(() => {
    setBox(null);
    if (!target) return;
    let shown = false;
    const look = () => {
      const el = [...document.querySelectorAll<HTMLElement>(target)].find((e) => e.getClientRects().length > 0);
      if (!el) return setBox(null);
      if (!shown) {
        shown = true;
        el.scrollIntoView({ block: 'center' });
      }
      const r = el.getBoundingClientRect();
      setBox((b) => (b && b.left === r.left && b.top === r.top && b.width === r.width && b.height === r.height ? b : { left: r.left, top: r.top, width: r.width, height: r.height }));
    };
    const timer = setInterval(look, 200);
    look();
    return () => clearInterval(timer);
  }, [target, route]);

  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const next = placeCard(box, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
    setAt((a) => (a && a.left === next.left && a.top === next.top ? a : next));
  }, [box, open, step]);

  const go = (n: number) => {
    sessionStorage.setItem(STEP_KEY, String(n));
    setStep(n);
    setOpen(true);
    router.push(STOPS[n]!.path);
  };
  const setUp = () => leaveExample(GET_STARTED);
  const here = stop && typeof location !== 'undefined' && location.pathname === stop.path;

  return (
    <>
      {/* In the page's own flow, above the header, so it covers none of the page. */}
      <div className="mx-1.5 mt-1.5 flex shrink-0 items-center justify-center gap-3 rounded-lg bg-agent-bg px-3 py-1.5 text-[12.5px] text-ink md:mr-2.5 md:ml-0">
        <span>
          <strong className="font-semibold">Example project.</strong> <span className="max-sm:hidden">Nothing here is real.</span>
        </span>
        {!open && (
          <button type="button" className="win-nodrag sf-tap underline underline-offset-2" onClick={() => go(step ?? 0)}>
            Resume tour
          </button>
        )}
        <button type="button" className="win-nodrag sf-tap rounded-full bg-ink px-3 py-0.5 font-medium text-bg" onClick={setUp}>
          Set up my repo
        </button>
      </div>
      {open && box && <div aria-hidden className="pointer-events-none fixed z-40 rounded-lg ring-2 ring-you" style={{ left: box.left - 3, top: box.top - 3, width: box.width + 6, height: box.height + 6 }} />}
      {open && stop && step !== null && (
        <div
          ref={card}
          role="dialog"
          aria-label={`Tour, stop ${step + 1} of ${STOPS.length}: ${stop.title}`}
          className="fixed z-50 flex w-[300px] max-w-[calc(100vw-32px)] flex-col gap-2 rounded-xl bg-panel p-3.5 text-[13px] shadow-pop ring-1 ring-line-2"
          style={at ? { left: at.left, top: Math.max(8, at.top - (box ? 0 : 48)) } : { visibility: 'hidden' }}
        >
          <p className="font-semibold">{stop.title}</p>
          <p className="text-dim">{stop.text}</p>
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs text-faint">
              {step + 1} of {STOPS.length}
            </span>
            <span className="flex items-center gap-1">
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Close
              </Button>
              {step > 0 && (
                <Button type="button" size="sm" variant="ghost" onClick={() => go(step - 1)}>
                  Back
                </Button>
              )}
              {!here && !box ? (
                <Button type="button" size="sm" onClick={() => go(step)}>
                  Show me
                </Button>
              ) : step < STOPS.length - 1 ? (
                <Button type="button" size="sm" onClick={() => go(step + 1)}>
                  Next
                </Button>
              ) : (
                <Button type="button" size="sm" onClick={setUp}>
                  Set up my repo
                </Button>
              )}
            </span>
          </div>
        </div>
      )}
    </>
  );
}
