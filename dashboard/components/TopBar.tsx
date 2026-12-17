'use client';

// The bar above every page: where you are, what waits for you, search, theme and sign-out.

import { Menu, Search } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@api/types.ts';
import { postAction } from '../lib/api';
import { needsYou } from '../lib/nav';
import type { Route } from '../lib/route';
import { applyTheme, storedChoice, type ThemeChoice } from '../lib/theme';
import { useSession } from './LiveProvider';
import { QueueIndicator } from './QueueIndicator';
import { openPalette, THEME_EVENT } from './shellEvents';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';

const PAGE: Record<string, string> = { workflow: 'Workflow', prs: 'Pull requests', tasks: 'Tasks', activity: 'Activity', settings: 'Settings', spend: 'Spend', ledger: 'Ledger' };

/** The breadcrumb's parts: where the page sits, then the page. */
function crumbs(route: Route | null, project: string | null): [string, string] | null {
  if (!route) return null;
  switch (route.kind) {
    case 'project':
      return [project ?? '', PAGE[route.tab]];
    case 'pr':
      return [project ?? '', `Pull request #${route.pr}`];
    case 'task':
      return [project ?? '', `Task #${route.task}`];
    case 'newTask':
      return [project ?? 'All projects', 'New task'];
    case 'tasks':
      return [project ?? 'All projects', 'Tasks'];
    case 'queue':
      return ['Factory', 'Queue'];
    case 'ledger':
      return ['All projects', 'Ledger'];
    case 'factory':
      return ['Factory', 'Settings'];
    case 'home':
      return ['Factory', 'All projects'];
    default:
      return null;
  }
}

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
    <ToggleGroup type="single" value={choice} onValueChange={(v) => v && pick(v as ThemeChoice)} aria-label="Theme" className="hidden rounded-md border border-line p-0.5 lg:flex">
      {(['dark', 'light', 'system'] as const).map((c) => (
        <ToggleGroupItem key={c} value={c} className="h-6 rounded px-2 text-xs capitalize text-dim hover:bg-transparent hover:text-ink data-[state=on]:bg-raise data-[state=on]:text-ink">
          {c}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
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

export function TopBar({ route, project, projects, onMenu }: { route: Route | null; project: string | null; projects: ProjectSummary[] | null; onMenu(): void }) {
  const c = crumbs(route, project);
  const current = projects?.find((p) => p.id === project);
  const waiting = current ? needsYou(current) : null;
  const total = waiting ? waiting.tasks + waiting.prs : 0;
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-bg/95 px-4 backdrop-blur">
      <button type="button" onClick={onMenu} aria-label="Open menu" className="grid size-9 place-items-center rounded-md text-dim hover:bg-raise hover:text-ink md:hidden">
        <Menu aria-hidden className="size-5" />
      </button>
      {c && (
        <p className="min-w-0 truncate text-sm">
          {c[0] === 'All projects' || c[0] === 'Factory' ? (
            <Link href="/" className="text-dim hover:text-ink hover:underline">
              {c[0]}
            </Link>
          ) : project ? (
            <Link href={`/p/${encodeURIComponent(project)}`} className="text-dim hover:text-ink hover:underline">
              {c[0]}
            </Link>
          ) : (
            <span className="text-dim">{c[0]}</span>
          )}
          <span className="text-dim"> / </span>
          <span className="font-semibold">{c[1]}</span>
        </p>
      )}
      <div className="ml-auto flex items-center gap-3">
        {project && total > 0 && (
          <Link
            href={waiting!.prs ? `/p/${encodeURIComponent(project)}/prs` : `/p/${encodeURIComponent(project)}/tasks`}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-st-needs/15 px-2.5 py-1 text-sm font-semibold text-st-needs hover:bg-st-needs/25"
          >
            <span aria-hidden className="size-2 rounded-full bg-st-needs" />
            {total} need{total === 1 ? 's' : ''} you
          </Link>
        )}
        <span className="hidden xl:block">
          <QueueIndicator active={route?.kind === 'queue'} />
        </span>
        <button
          type="button"
          onClick={openPalette}
          className="flex items-center gap-2 whitespace-nowrap rounded-md border border-line bg-panel px-2.5 py-1 text-sm text-dim hover:text-ink sm:min-w-56"
        >
          <Search aria-hidden className="size-3.5" />
          <span className="hidden flex-1 text-left sm:inline">{project ? `Search ${project}` : 'Jump or act'}</span>
          <kbd className="code hidden text-xs sm:inline">⌘K</kbd>
        </button>
        <ThemeSwitch />
        <SignOut />
      </div>
    </header>
  );
}
