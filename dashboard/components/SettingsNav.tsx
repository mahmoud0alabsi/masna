'use client';

// The section list beside a settings page. Settings is one area with three groups: the open
// project, its connections, and this computer (what applies to every project). The groups of the
// page you are on mark the section on screen as you scroll and jump smoothly when you pick one;
// the other page's entries are links to it. Wide screens get a sticky list; phones get a row of pills
// under the top bar.

import Link from 'next/link';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { activeSection, sectionOfHash } from '../lib/sectionSpy';

export interface NavSection {
  id: string;
  label: string;
  danger?: boolean;
  /** Set when the section is on another page; without it the entry jumps within this page. */
  href?: string;
}

export interface NavGroup {
  label: string;
  /** The page the group lives on, when it is not this one. Phones show the whole group as one pill. */
  href?: string;
  sections: NavSection[];
}

/** The settings of every project on this computer, as entries for a project's settings page. */
export const COMPUTER_SECTIONS = [
  { id: 'agents', label: 'Agents and sign-in' },
  { id: 'engine', label: 'Engine and limits' },
  { id: 'projects', label: 'Projects' },
] as const;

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
    const timers: ReturnType<typeof setTimeout>[] = [];
    // The section a link names, or the one that now holds what an older link named (#queue, #you).
    const owner = sectionOfHash(hash, list);
    if (owner) {
      // A link to a section (such as the old Queue address): mark it, and put its top at the top
      // of the panel. Sections that load their own data change height a moment later, so the
      // jump is repeated once they have settled, unless the reader has scrolled away by then.
      pinned.current = owner;
      setActive(owner);
      const jump = () => {
        if (pinned.current === owner) (document.getElementById(hash) ?? document.getElementById(owner))?.scrollIntoView({ block: 'start' });
      };
      timers.push(setTimeout(jump, 350), setTimeout(jump, 1200));
    } else measure();
    return () => {
      timers.forEach(clearTimeout);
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

const ITEM = 'block rounded-[7px] px-2.5 py-1.5 text-[13px] font-medium';
const PILL = 'block rounded-[7px] px-[11px] py-1.5 text-[13px] font-medium whitespace-nowrap';

export function SettingsNav({ groups }: { groups: NavGroup[] }) {
  const here = groups.flatMap((g) => g.sections.filter((s) => !s.href));
  const [active, pick] = useActive(here.map((s) => s.id));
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
  // Phones: this page's sections as pills, then one pill for each other page.
  const phone: NavSection[] = groups.flatMap((g) => (g.href ? [{ id: `go-${g.label}`, label: g.label, href: g.href }] : g.sections));
  return (
    <>
      <nav aria-label="Settings sections" className="hidden md:block">
        {/* The work panel scrolls, not the window: the list sticks 24px under the panel's top edge (the
            panel's own padding), and scrolls by itself when it is taller than the panel. The padding
            and matching negative margin leave room for focus rings. */}
        <div className="sticky top-6 -m-1 flex max-h-[calc(100vh-7.5rem)] flex-col gap-3 overflow-y-auto p-1">
          {groups.map((g) => (
            <div key={g.label} role="group" aria-labelledby={`set-${g.label}`}>
              <p id={`set-${g.label}`} className="truncate px-2.5 pb-1 text-xs font-semibold text-faint">
                {g.label}
              </p>
              <ul className="flex flex-col gap-px">
                {g.sections.map((s) => {
                  const on = !s.href && s.id === active;
                  const tone = on ? (s.danger ? 'bg-bad-bg text-bad' : 'bg-sunk text-ink') : s.danger ? 'text-bad/80 hover:text-bad' : 'text-dim hover:text-ink';
                  return (
                    <li key={s.href ?? s.id}>
                      {s.href ? (
                        <Link href={s.href} className={`${ITEM} truncate ${tone}`}>
                          {s.label}
                        </Link>
                      ) : (
                        <a href={`#${s.id}`} onClick={(e) => go(e, s.id)} aria-current={on ? 'location' : undefined} className={`${ITEM} ${tone}`}>
                          {s.label}
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>
      {/* On a phone the window scrolls under the 56px header, so the row sticks just below it. */}
      <nav aria-label="Settings sections" className="sticky top-14 z-20 -mx-4 border-b border-line bg-panel/95 px-4 py-2 backdrop-blur md:hidden">
        <ul ref={pills} className="relative flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {phone.map((s) => {
            const on = !s.href && s.id === active;
            const tone = on ? (s.danger ? 'bg-bad-bg text-bad' : 'bg-sunk text-ink ring-1 ring-line ring-inset') : s.danger ? 'text-bad' : 'text-dim hover:text-ink';
            return (
              <li key={s.href ?? s.id} className="shrink-0">
                {s.href ? (
                  <Link href={s.href} className={`${PILL} ${tone}`}>
                    {s.label} <span aria-hidden>›</span>
                  </Link>
                ) : (
                  <a href={`#${s.id}`} onClick={(e) => go(e, s.id)} aria-current={on ? 'location' : undefined} className={`${PILL} ${tone}`}>
                    {s.label}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
