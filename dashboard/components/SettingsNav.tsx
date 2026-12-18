'use client';

// The section menu beside a settings page. It marks the section on screen as you scroll, and
// jumps smoothly when you pick one. Wide screens get a sticky list; phones get a row of pills
// under the top bar.

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { activeSection } from '../lib/sectionSpy';

export interface NavSection {
  id: string;
  label: string;
  danger?: boolean;
}

const LINE = 120;

function useActive(ids: string[]): [string | null, (id: string) => void] {
  const [active, setActive] = useState<string | null>(ids[0] ?? null);
  const pinned = useRef<string | null>(null);
  const key = ids.join('|');
  useEffect(() => {
    const list = key ? key.split('|') : [];
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (pinned.current) return;
      const els = list.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
      if (!els.length) return;
      const tops = els.map((e) => ({ id: e.id, top: e.getBoundingClientRect().top }));
      const atBottom = els[els.length - 1].getBoundingClientRect().bottom <= window.innerHeight + 2;
      setActive(activeSection(tops, { line: LINE, atBottom }));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    // A pick holds until the reader scrolls on their own.
    const unpin = () => {
      pinned.current = null;
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', onScroll);
    window.addEventListener('wheel', unpin, { passive: true });
    window.addEventListener('touchstart', unpin, { passive: true });
    window.addEventListener('keydown', unpin);
    const hash = decodeURIComponent(location.hash.slice(1));
    if (hash && list.includes(hash)) setActive(hash);
    else measure();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('wheel', unpin);
      window.removeEventListener('touchstart', unpin);
      window.removeEventListener('keydown', unpin);
    };
  }, [key]);
  const pick = (id: string) => {
    pinned.current = id;
    setActive(id);
  };
  return [active, pick];
}

export function SettingsNav({ sections }: { sections: NavSection[] }) {
  const [active, pick] = useActive(sections.map((s) => s.id));
  const pills = useRef<HTMLUListElement>(null);
  // Keep the phone row's current pill in view as the page scrolls.
  useEffect(() => {
    const row = pills.current;
    const el = row?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!row || !el || row.offsetParent === null) return;
    row.scrollTo({ left: el.offsetLeft - row.clientWidth / 2 + el.clientWidth / 2, behavior: 'smooth' });
  }, [active]);
  const go = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    pick(id);
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    history.replaceState(null, '', `#${id}`);
    el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  };
  return (
    <>
      <nav aria-label="Settings sections" className="hidden md:block">
        <ul className="sticky top-20 flex flex-col gap-0.5 border-l border-line">
          {sections.map((s) => {
            const on = s.id === active;
            return (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  onClick={(e) => go(e, s.id)}
                  aria-current={on ? 'location' : undefined}
                  className={`-ml-px block border-l-2 py-1.5 pr-3 pl-4 text-sm transition-colors ${
                    on
                      ? `${s.danger ? 'border-st-stuck text-st-stuck' : 'border-ink text-ink'} font-medium`
                      : `border-transparent ${s.danger ? 'text-st-stuck/80 hover:text-st-stuck' : 'text-dim hover:text-ink'} hover:border-line`
                  }`}
                >
                  {s.label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <nav aria-label="Settings sections" className="sticky top-14 z-20 -mx-4 border-b border-line bg-bg/95 px-4 py-2 backdrop-blur md:hidden">
        <ul ref={pills} className="relative flex gap-1.5 overflow-x-auto">
          {sections.map((s) => {
            const on = s.id === active;
            return (
              <li key={s.id} className="shrink-0">
                <a
                  href={`#${s.id}`}
                  onClick={(e) => go(e, s.id)}
                  aria-current={on ? 'location' : undefined}
                  className={`block rounded-full border px-3 py-1 text-sm whitespace-nowrap ${
                    on ? (s.danger ? 'border-st-stuck bg-st-stuck text-on-accent' : 'border-ink bg-ink text-bg') : `border-line ${s.danger ? 'text-st-stuck' : 'text-dim'}`
                  }`}
                >
                  {s.label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
