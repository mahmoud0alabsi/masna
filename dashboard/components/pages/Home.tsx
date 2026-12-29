'use client';

// `/`: the Inbox of every project. A first run (no project yet, or setup unfinished with nothing to
// show) goes to Get started instead, and a computer with one project goes to that project's Inbox,
// which is the same list with the open task beside it.

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { inboxOf } from '../../lib/inbox';
import { needsYouTotal } from '../../lib/nav';
import { GET_STARTED, inboxHref } from '../../lib/route';
import { lastActivity } from '../../lib/projects';
import { homeShows } from '../../lib/setup';
import { InboxList } from '../home/InboxList';
import { InboxSkeleton } from '../home/InboxSkeleton';
import { ProjectsSection } from '../home/ProjectsSection';
import { useSetupReport } from '../home/setup/useSetupReport';
import { useLive } from '../LiveProvider';
import { State } from '../State';
import { useInbox, useWide } from '../useInbox';
import { useNow } from '../useNow';

export function Home() {
  const { projects, projectsError } = useLive();
  const router = useRouter();
  const setup = useSetupReport();
  const nowMs = useNow(15_000);
  const wide = useWide();
  // The same lists as a project's Inbox, for every project at once.
  const ids = projects ? projects.map((p) => p.id).sort() : null;
  const inbox = useInbox(ids && ids.length ? ids : null);

  // Checks that cannot be read must not keep anyone from their Inbox, and neither must a slow look:
  // a computer that was ready last time is taken as ready until the answer says otherwise.
  const ok = setup.report ? setup.report.ok : setup.error ? true : setup.remembered;
  const hasWork = inbox.sources ? inbox.sources.some((s) => s.tasks.length > 0 || (s.prs?.length ?? 0) > 0) : inbox.error ? true : null;
  const shows = homeShows({ projects: ids, ok, hasWork });
  const to = shows === 'get-started' ? GET_STARTED : typeof shows === 'object' ? inboxHref(shows.project) : null;
  useEffect(() => {
    if (to) router.replace(to);
  }, [to, router]);

  if (projectsError) return <State kind="error" text={projectsError} />;
  // Until it is known what `/` shows, the Inbox's placeholder. With several projects that is almost
  // always the Inbox, so its frame is drawn already and only the list waits.
  const waits = shows !== 'inbox';
  if (!projects || (waits && projects.length < 2)) return <InboxSkeleton className="max-w-3xl" />;

  // Projects stand beside the list where the window has room (all of them), and above it otherwise
  // (the first few): under the whole list nobody would reach them.
  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 xl:flex-row xl:items-start xl:justify-center xl:gap-8">
      <h1 className="sr-only">Inbox, all projects</h1>
      <ProjectsSection projects={projects} nowMs={nowMs} activity={inbox.sources ? lastActivity(inbox.sources) : {}} limit={wide ? undefined : 4} className="w-full max-w-3xl max-xl:border-b max-xl:border-line max-xl:pb-2 xl:sticky xl:top-0 xl:order-2 xl:w-[340px] xl:shrink-0" />
      <section aria-label="Inbox" className="w-full max-w-3xl min-w-0 xl:flex-1 2xl:max-w-none">
        {inbox.error && <State kind="error" text={inbox.error} />}
        {inbox.sources && !waits ? (
          <InboxList inbox={inboxOf(inbox.sources, nowMs)} needsYou={needsYouTotal(projects)} now={nowMs} doneLimit={wide ? 8 : 3} columns />
        ) : (
          !inbox.error && <InboxSkeleton />
        )}
      </section>
    </div>
  );
}
