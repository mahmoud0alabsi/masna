'use client';

// A project's home. On a wide window it is a split: the list of what waits for you, what the
// agents are doing and what finished lately, with one of them open beside it (the first that needs
// you, or the one `?task=` names). On a narrower one the list is the page and a row opens the task.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type MouseEvent } from 'react';
import { inboxOf, inboxOpens } from '../../lib/inbox';
import { PLACE_KEY, placeToRestore, writePlace } from '../../lib/inboxPlace';
import { needsYouTotal } from '../../lib/nav';
import { inboxHref, taskHref, tasksHref } from '../../lib/route';
import { InboxList } from '../home/InboxList';
import { InboxSkeleton } from '../home/InboxSkeleton';
import { MemoryNotes } from '../workflow/MemoryNotes';
import { useProjects } from '../LiveProvider';
import { LoadingLine } from '../LoadingLine';
import { State } from '../State';
import { InboxSelect, useInbox, useWide } from '../useInbox';
import { useNow } from '../useNow';
import { RouteOverride, useRoute } from '../useRoute';
import { TaskPage } from './TaskPage';

const asked = (): number | null => {
  const v = new URLSearchParams(location.search).get('task');
  return v && /^[1-9]\d{0,9}$/.test(v) ? Number(v) : null;
};

// When Back was last pressed, for the list to know it is being come back to. The listener is the
// module's, not the page's: the Inbox is not on screen at the moment Back is pressed.
let backAt: number | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    backAt = Date.now();
  });
}
/** The work panel, which is what scrolls from tablet width up. */
const panel = (): HTMLElement | null => document.querySelector('main');

/** Opening a row from the list that is the whole page: remember how far the list was scrolled. */
function rememberPlace(project: string, e: MouseEvent) {
  if (!(e.target instanceof Element) || !e.target.closest('a[href]')) return;
  try {
    sessionStorage.setItem(PLACE_KEY, writePlace(project, window.scrollY, panel()?.scrollTop ?? 0));
  } catch {
    /* storage blocked: the list opens at its top */
  }
}

export function Inbox() {
  const route = useRoute();
  const router = useRouter();
  const project = route?.kind === 'project' ? route.project : null;
  const projects = useProjects();
  const now = useNow(30_000);
  const wide = useWide();
  const ids = useMemo(() => (project ? [project] : null), [project]);
  const { sources, error } = useInbox(ids);
  // The task the address names. A row or a key changes it without leaving the page.
  const [named, setNamed] = useState<number | null>(null);
  // The task opened when the address names none: chosen once, so it does not jump away when the list changes.
  const [first, setFirst] = useState<{ project: string; task: number | null } | null>(null);
  useEffect(() => {
    const read = () => setNamed(asked());
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [project]);
  const select = useCallback(
    (task: number) => {
      if (!project) return;
      history.pushState(history.state, '', `${inboxHref(project)}?task=${task}`);
      setNamed(task);
    },
    [project],
  );
  const inbox = useMemo(() => (sources ? inboxOf(sources, now) : null), [sources, now]);
  useEffect(() => {
    if (inbox && project && first?.project !== project) setFirst({ project, task: inboxOpens(inbox) });
  }, [inbox, first, project]);
  // Without room for the split, a link that names a task goes to that task's own page.
  useEffect(() => {
    if (wide === false && named && project) router.replace(taskHref(project, named));
  }, [wide, named, project, router]);

  // Back from a task to the list that is the whole page: once the list is drawn again, go to
  // where it was. Before the paint, so the top of the list never flashes.
  const listed = Boolean(inbox) && wide === false;
  useLayoutEffect(() => {
    if (!listed || !project) return;
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(PLACE_KEY);
      sessionStorage.removeItem(PLACE_KEY);
    } catch {
      /* storage blocked */
    }
    const place = placeToRestore(raw, project, backAt, Date.now());
    backAt = null;
    if (!place) return;
    window.scrollTo(0, place.window);
    const el = panel();
    if (el) el.scrollTop = place.panel;
  }, [listed, project]);

  // Until the browser has said how wide the window is (one frame), nothing: either placeholder could be the wrong one.
  if (!project || wide === null) return null;
  const open = named ?? (first?.project === project ? first.task : null);
  if (wide && open)
    return (
      <InboxSelect.Provider value={select}>
        <RouteOverride value={{ kind: 'task', project, task: open }}>
          {/* The same page for every task, so its list stays as it is; the task itself starts over inside. */}
          <TaskPage />
        </RouteOverride>
      </InboxSelect.Provider>
    );
  if (error && !sources) return <State kind="error" text={error} className="xl:p-6" />;
  if (!inbox)
    // The same frame as the page that is coming: the list at the left with the task beside it
    // (when there will be one to open), or the list as the whole page.
    return wide ? (
      <div className="flex w-full min-h-0 flex-1 flex-row">
        <div className="sf-list w-[340px] shrink-0 overflow-y-auto border-r border-line">
          <div className="px-2 pt-1.5 pb-3.5">
            <InboxSkeleton />
          </div>
        </div>
        {/* The task's side stays empty under its loading line: nothing of a task is drawn before it is read. */}
        <div className="relative min-w-0 flex-1">
          <LoadingLine show={Boolean(named) || needsYouTotal(projects, project) > 0} label="Loading the task" />
        </div>
      </div>
    ) : (
      <div className="mx-auto w-full max-w-3xl">
        <InboxSkeleton />
      </div>
    );

  const pipeline = projects?.find((p) => p.id === project)?.pipeline;
  const list = <InboxList inbox={inbox} needsYou={needsYouTotal(projects, project)} now={now} />;
  const rest = (
    <p className="px-2.5 pt-2 text-xs text-faint">
      Everything else is in{' '}
      <Link href={tasksHref(project)} className="text-dim underline underline-offset-2 hover:text-ink">
        Tasks
      </Link>
      {pipeline === false ? '. Tasks are off for this project: Masna only judges its pull requests.' : '.'}
    </p>
  );
  if (wide)
    // Nothing to open yet: the list keeps its place, and the pane says so.
    return (
      <div className="flex w-full min-h-0 flex-1 flex-row">
        <h1 className="sr-only">Inbox for {project}</h1>
        <div className="sf-list w-[340px] shrink-0 overflow-y-auto border-r border-line">
          <div className="flex min-h-full flex-col px-2 pt-1.5 pb-3.5">
          {error && <State kind="error" text={error} />}
          <MemoryNotes project={project} className="mb-2" />
          {list}
          {rest}
          </div>
        </div>
        <p className="grid flex-1 place-items-center px-6 text-center text-[13px] text-faint">No task is open. When one needs you, it opens here.</p>
      </div>
    );
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-1" onClickCapture={(e) => rememberPlace(project, e)}>
      <h1 className="sr-only">Inbox for {project}</h1>
      {error && <State kind="error" text={error} />}
      <MemoryNotes project={project} />
      {list}
      {rest}
    </div>
  );
}
