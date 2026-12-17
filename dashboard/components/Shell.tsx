'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { applyTheme, storedChoice, type ThemeChoice } from '../lib/theme';
import { isLoginPage, type ProjectTab } from '../lib/route';
import { postAction } from '../lib/api';
import { NotFound } from './NotFound';
import { useProjects, useSession } from './LiveProvider';
import { Palette } from './Palette';
import { QueueIndicator } from './QueueIndicator';
import { StatusLight } from './StatusLight';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';
import { useNow } from './useNow';
import { factoryLive } from '../lib/projects';
import { useRoute } from './useRoute';

const TABS: { tab: ProjectTab; label: string; path: string }[] = [
  { tab: 'orchestration', label: 'Orchestration', path: '' },
  { tab: 'pipeline', label: 'Pipeline', path: '/pipeline' },
  { tab: 'prs', label: 'Pull requests', path: '/prs' },
  { tab: 'tasks', label: 'Tasks', path: '/tasks' },
  { tab: 'settings', label: 'Settings', path: '/settings' },
  { tab: 'spend', label: 'Spend', path: '/spend' },
];

/** Opens the ⌘K palette. */
export const PALETTE_EVENT = 'sf:palette';
export const openPalette = () => window.dispatchEvent(new Event(PALETTE_EVENT));
/** Tells the theme switch that something else (the palette) changed the theme. */
export const THEME_EVENT = 'sf:theme';
export const setTheme = (c: ThemeChoice) => {
  applyTheme(c);
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: c }));
};

function ThemeSwitch() {
  const [choice, setChoice] = useState<ThemeChoice>('system');
  useEffect(() => {
    const c = storedChoice();
    setChoice(c);
    applyTheme(c); // re-attaches the OS listener for "system"
    const sync = (e: Event) => setChoice((e as CustomEvent<ThemeChoice>).detail);
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);
  const pick = (c: ThemeChoice) => {
    setChoice(c);
    applyTheme(c);
  };
  return (
    <ToggleGroup
      type="single"
      value={choice}
      onValueChange={(v) => v && pick(v as ThemeChoice)}
      aria-label="Theme"
      className="rounded-md border border-line p-0.5"
    >
      {(['dark', 'light', 'system'] as const).map((c) => (
        <ToggleGroupItem key={c} value={c} className="h-6 rounded px-2 text-xs capitalize text-dim hover:bg-transparent hover:text-ink data-[state=on]:bg-raise data-[state=on]:text-ink">
          {c}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** When the factory last heard from GitHub, across all projects. Breathes while checks are fresh. */
function LiveLight() {
  const projects = useProjects();
  const now = useNow(15_000);
  const live = projects ? factoryLive(projects, now) : null;
  if (!live) return null;
  return <StatusLight tone={live.tone} pulse={live.pulse} label={live.label} className={`mono text-xs ${live.tone === 'stuck' ? 'text-st-stuck' : 'text-dim'}`} />;
}

function SignOut() {
  const { session } = useSession();
  if (!session?.passwordSet || !session.authed) return null;
  const out = async () => {
    await postAction('/api/logout', {}, session.csrf);
    location.href = '/login';
  };
  return (
    <button type="button" onClick={out} className="whitespace-nowrap text-sm text-dim hover:text-ink">
      Sign out
    </button>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute();
  const pathname = usePathname();
  const projects = useProjects();
  const project = route && 'project' in route && route.project ? route.project : null;
  const tab: ProjectTab | null =
    route?.kind === 'project' ? route.tab : route?.kind === 'pr' ? 'prs' : route?.kind === 'task' || (route?.kind === 'newTask' && project) || (route?.kind === 'tasks' && project) ? 'tasks' : null;

  if (isLoginPage(route, pathname)) return <main className="mx-auto max-w-md px-4 py-16">{children}</main>;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/95 backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <svg width="22" height="22" viewBox="100 100 312 324" aria-hidden className="text-teal">
              <g fill="none" stroke="currentColor" strokeWidth="26" strokeLinecap="round" strokeLinejoin="round">
                <rect x="120" y="120" width="104" height="104" rx="24" fill="currentColor" />
                <rect x="288" y="120" width="104" height="104" rx="24" />
                <rect x="204" y="300" width="104" height="104" rx="24" />
                <path d="M172 224v44h84v32M340 224v44h-84" />
              </g>
            </svg>
            Software Factory
          </Link>
          {project && (
            <>
              <span className="text-dim" aria-hidden>
                /
              </span>
              <Link href={`/p/${encodeURIComponent(project)}`} className="mono text-sm">
                {project}
              </Link>
            </>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <LiveLight />
            <QueueIndicator active={route?.kind === 'queue'} />
            <Link href="/ledger" className={`text-sm ${route?.kind === 'ledger' ? 'text-ink' : 'text-dim hover:text-ink'}`}>
              Ledger
            </Link>
            <Link href="/settings" className={`text-sm ${route?.kind === 'factory' ? 'text-ink' : 'text-dim hover:text-ink'}`}>
              Settings
            </Link>
            <button
              type="button"
              onClick={openPalette}
              className="flex items-center gap-2 whitespace-nowrap rounded-md border border-line px-2.5 py-1 text-sm text-dim hover:text-ink"
            >
              Jump or act
              <kbd className="mono text-xs">⌘K</kbd>
            </button>
            <ThemeSwitch />
            <SignOut />
          </div>
        </div>
        {project && (
          <nav aria-label="Project" className="flex gap-1 overflow-x-auto px-3">
            {TABS.map((t) => (
              <Link
                key={t.tab}
                href={`/p/${encodeURIComponent(project)}${t.path}`}
                aria-current={tab === t.tab ? 'page' : undefined}
                className={`whitespace-nowrap border-b-2 px-2.5 py-2 text-sm ${tab === t.tab ? 'border-teal text-ink' : 'border-transparent text-dim hover:text-ink'}`}
              >
                {t.label}
              </Link>
            ))}
          </nav>
        )}
      </header>
      <main className="flex-1 px-4 py-5">
        {route?.kind === 'notFound' ? (
          <NotFound />
        ) : project && projects && !projects.some((p) => p.id === project) ? (
          <NotFound what={`No project called ${project}.`} />
        ) : (
          children
        )}
      </main>
      <Palette />
    </div>
  );
}
