'use client';

// Every page: the sidebar on the left (a drawer on phones), the top bar, then the page.

import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { readCollapsed, SIDEBAR_KEY } from '../lib/nav';
import { isLoginPage } from '../lib/route';
import { NotFound } from './NotFound';
import { useProjects } from './LiveProvider';
import { Palette } from './Palette';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import { useRoute } from './useRoute';

export { openPalette, PALETTE_EVENT, setTheme, THEME_EVENT } from './shellEvents';

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute();
  const pathname = usePathname();
  const projects = useProjects();
  const project = route && 'project' in route && route.project ? route.project : null;
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(readCollapsed(localStorage.getItem(SIDEBAR_KEY)));
    } catch {
      /* storage blocked: stay open */
    }
  }, []);
  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(SIDEBAR_KEY, c ? 'open' : 'collapsed');
      } catch {
        /* storage blocked: this page only */
      }
      return !c;
    });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '[' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target)) toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setDrawer(false), [pathname]);

  if (isLoginPage(route, pathname)) return <main className="mx-auto max-w-md px-4 py-16">{children}</main>;

  const unknown = project && projects && !projects.some((p) => p.id === project);
  const shownProject = unknown ? null : project;
  // The workflow and a task's run fill the window on wide screens: a canvas with panels beside it.
  const bleed = !unknown && (route?.kind === 'task' || (route?.kind === 'project' && route.tab === 'workflow'));

  return (
    <div className="flex min-h-screen">
      <aside
        aria-label="Sidebar"
        className={`sticky top-0 hidden h-screen shrink-0 border-r border-line bg-panel transition-[width] duration-150 md:block ${collapsed ? 'w-16' : 'w-60'}`}
      >
        <Sidebar route={route} project={shownProject} projects={projects} collapsed={collapsed} onToggle={toggle} />
      </aside>
      <Dialog open={drawer} onOpenChange={setDrawer}>
        <DialogContent
          showCloseButton={false}
          className="top-0 left-0 h-full max-w-64 translate-x-0 translate-y-0 gap-0 rounded-none border-0 border-r p-0 sm:max-w-64 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100"
        >
          <DialogTitle className="sr-only">Menu</DialogTitle>
          <Sidebar route={route} project={shownProject} projects={projects} collapsed={false} onNavigate={() => setDrawer(false)} />
        </DialogContent>
      </Dialog>
      <div className={`flex min-w-0 flex-1 flex-col ${bleed ? 'xl:h-screen' : ''}`}>
        <TopBar route={route} project={shownProject} projects={projects} onMenu={() => setDrawer(true)} />
        <main className={`flex-1 px-4 py-6 md:px-8 ${bleed ? 'xl:flex xl:min-h-0 xl:p-0' : ''}`}>
          {route?.kind === 'notFound' ? <NotFound /> : unknown ? <NotFound what={`No project called ${project}.`} /> : children}
        </main>
      </div>
      <Palette />
    </div>
  );
}
