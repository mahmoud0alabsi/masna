'use client';

// Every page: the sidebar on the left (a drawer on phones), the header bar, then the page on its
// work panel. Sidebar and header sit straight on the page background; only the panel is raised.

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { opensNewTask, readCollapsed, SIDEBAR_KEY, togglesSidebar } from '../lib/nav';
import { isLoginPage } from '../lib/route';
import { NotFound } from './NotFound';
import { useProjects } from './LiveProvider';
import { Palette } from './Palette';
import { inExample } from '../lib/exampleMode';
import { GET_STARTED } from '../lib/route';
import { Tour } from './tour/Tour';
import { useWelcome } from './tour/useWelcome';
import { Welcome } from './tour/Welcome';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import { useRoute } from './useRoute';
import { FoldButton, useWindowTop, WindowArrows } from './WindowControls';

import { keysBlocked, typing } from './shellEvents';

export { openPalette, PALETTE_EVENT, setTheme, THEME_EVENT } from './shellEvents';

export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute();
  const pathname = usePathname();
  const router = useRouter();
  const projects = useProjects();
  const project = route && 'project' in route && route.project ? route.project : null;
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const welcome = useWelcome(route);
  const [example, setExample] = useState(false);
  useEffect(() => setExample(inExample()), []);
  const top = useWindowTop();
  // A folded sidebar shows itself, over the page, while the pointer is on its fold button or on it.
  const [peek, setPeek] = useState(false);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const side = useRef<HTMLDivElement>(null);
  const onPeek = (on: boolean) => {
    clearTimeout(leaving.current);
    // Opens after a moment, so a click on the way past opens the sidebar for good; closes late enough to cross to it.
    if (on) leaving.current = setTimeout(() => setPeek(true), 180);
    else {
      // A menu opened from it (the project switcher) is drawn outside it: it stays for as long as that is open.
      const close = () => {
        if (side.current?.querySelector('[aria-haspopup][aria-expanded="true"]')) leaving.current = setTimeout(close, 250);
        else setPeek(false);
      };
      leaving.current = setTimeout(close, 250);
    }
  };
  useEffect(() => () => clearTimeout(leaving.current), []);
  // Open for good or by hover. `wide` stays through the closing, so the content leaves with the width.
  const open = !collapsed || peek;
  const [lag, setLag] = useState(open);
  useEffect(() => {
    if (open) return setLag(true);
    const t = setTimeout(() => setLag(false), 200);
    return () => clearTimeout(t);
  }, [open]);
  const wide = open || lag;
  // How the page is being worked with, for the focus ring (app/globals.css).
  useEffect(() => {
    const root = document.documentElement;
    const pointer = () => root.removeAttribute('data-keys');
    const key = (e: KeyboardEvent) => e.key === 'Tab' && !e.metaKey && !e.ctrlKey && root.setAttribute('data-keys', '');
    window.addEventListener('pointerdown', pointer, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', pointer, true);
      window.removeEventListener('keydown', key, true);
    };
  }, []);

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
  // A task needs a project that takes tasks: this one, or any when none is open.
  const newTask = (projects ?? []).some((p) => p.pipeline && (!project || p.id === project)) ? (project ? `/p/${encodeURIComponent(project)}/tasks/new` : '/tasks/new') : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (newTask && opensNewTask(e, keysBlocked(e.target))) {
        e.preventDefault();
        router.push(newTask);
        return;
      }
      if (!togglesSidebar(e, typing(e.target))) return;
      // Ctrl+B belongs to the browser in some of them (bookmarks); here it is the sidebar's.
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newTask, router]);
  useEffect(() => {
    setDrawer(false);
    setPeek(false);
  }, [pathname]);

  if (isLoginPage(route, pathname))
    return (
      <>
        {/* In the desktop app on a Mac the window has no title bar: this page too needs a top to move it by. */}
        <div aria-hidden className="win-drag fixed inset-x-0 top-0 hidden h-[52px] mactop:block" />
        <main className="mx-auto max-w-md px-4 py-16">{children}</main>
      </>
    );

  if (welcome.state === 'show')
    return (
      <Welcome
        onSetUp={() => {
          welcome.done();
          router.push(GET_STARTED);
        }}
      />
    );

  const unknown = project && projects && !projects.some((p) => p.id === project);
  const shownProject = unknown ? null : project;
  // The workflow, a task and the Inbox (a list with the open task beside it) fill the work panel on
  // wide screens: columns that scroll on their own.
  const bleed = !unknown && (route?.kind === 'task' || (route?.kind === 'project' && (route.tab === 'workflow' || route.tab === 'inbox') && !route.old));

  // A task's page pins its action bar to the panel's edges by the padding it knows; every other page gets the tighter one.
  const taskPad = route?.kind === 'task';
  const over = collapsed && wide;
  // Over the Mac's window buttons' row: one set of controls that never moves, whether the sidebar is folded or not.
  const lights = top.top === 'inset';

  return (
    // From tablet width up the window itself does not scroll: the work panel does. Phones keep the
    // ordinary page scroll under a sticky header.
    <div className="flex min-h-screen md:h-screen md:min-h-0 md:overflow-hidden">
      <aside
        aria-label="Sidebar"
        className={`relative hidden h-full shrink-0 motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out md:block ${collapsed ? 'w-14' : 'w-[212px]'}`}
      >
        {/* The one sidebar: shown by hover it widens over the page, which does not move. */}
        <div
          ref={side}
          data-peek={over || undefined}
          onPointerEnter={() => collapsed && peek && onPeek(true)}
          onPointerLeave={() => collapsed && onPeek(false)}
          className={`absolute inset-y-0 left-0 z-40 overflow-hidden motion-safe:transition-[width,box-shadow] motion-safe:duration-200 motion-safe:ease-out ${open ? 'w-[212px]' : 'w-14'} ${over ? 'bg-bg' : ''} ${collapsed && peek ? 'shadow-pop' : ''}`}
        >
          {/* Laid out at its full width while the edge moves, so nothing inside wraps or jumps. */}
          <div className={`h-full ${wide ? 'w-[212px]' : 'w-14'}`}>
            <Sidebar route={route} project={shownProject} projects={projects} collapsed={!wide} peeking={over} top={top} onToggle={toggle} onPeek={onPeek} onNavigate={over ? () => setPeek(false) : undefined} />
          </div>
        </div>
      </aside>
      <Dialog open={drawer} onOpenChange={setDrawer}>
        <DialogContent
          showCloseButton={false}
          className="top-0 left-0 h-full max-w-64 translate-x-0 translate-y-0 gap-0 rounded-none border-0 border-r border-line bg-sunk p-0 sm:max-w-64 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100"
        >
          <DialogTitle className="sr-only">Menu</DialogTitle>
          <Sidebar route={route} project={shownProject} projects={projects} collapsed={false} top={top} onNavigate={() => setDrawer(false)} />
        </DialogContent>
      </Dialog>
      <div className="flex min-w-0 flex-1 flex-col md:min-h-0">
        {example && <Tour route={route} />}
        <TopBar route={route} projects={projects} onMenu={() => setDrawer(true)} top={top} collapsed={collapsed} onToggle={toggle} onPeek={onPeek} />
        {/* The one raised surface, as in the approved design: a hairline ring outside the panel and a soft shadow under it. */}
        <main
          className={`relative mx-1.5 mb-1.5 flex-1 rounded-xl bg-panel bg-[radial-gradient(70%_320px_at_55%_-80px,var(--glow),transparent)] px-4 py-6 shadow-pop md:mr-2.5 md:mb-2.5 md:ml-0 md:min-h-0 md:overflow-y-auto ${taskPad ? 'md:px-8' : 'md:px-[26px] md:pt-[18px] md:pb-7'} ${
            bleed ? 'xl:flex xl:overflow-hidden xl:p-0' : ''
          }`}
        >
          {route?.kind === 'notFound' ? <NotFound /> : unknown ? <NotFound what={`No project called ${project}.`} /> : children}
        </main>
      </div>
      {/* Last of the three in the page: a drag region later in the page takes back the clicks of what came before it. */}
      {lights && (
        <div
          className="win-nodrag fixed top-[13px] left-[84px] z-50 hidden h-[26px] items-center gap-2 md:flex"
          onPointerOver={() => collapsed && peek && onPeek(true)}
          onPointerLeave={() => collapsed && onPeek(false)}
        >
          <FoldButton collapsed={collapsed} onToggle={toggle} onPeek={onPeek} />
          <WindowArrows top={top} className="flex" />
        </div>
      )}
      <Palette />
      {/* A first launch: blank for the moment it takes to know whether the welcome screen comes. */}
      {welcome.state === 'wait' && <div aria-hidden className="fixed inset-0 z-[60] bg-bg" />}
    </div>
  );
}
