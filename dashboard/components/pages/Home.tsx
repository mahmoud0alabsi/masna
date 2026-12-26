'use client';

// `/`: the Inbox of every project. A first run (no project yet, or setup unfinished with nothing to
// show) goes to Get started instead, and a computer with one project goes to that project's Inbox,
// which is the same list with the open task beside it.

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { inboxOf } from '../../lib/inbox';
import { needsYouTotal } from '../../lib/nav';
import { GET_STARTED, inboxHref } from '../../lib/route';
import { homeShows } from '../../lib/setup';
import { InboxList } from '../home/InboxList';
import { ProjectsSection } from '../home/ProjectsSection';
import { useSetupReport } from '../home/setup/useSetupReport';
import { useLive } from '../LiveProvider';
import { State } from '../State';
import { useInbox } from '../useInbox';
import { useNow } from '../useNow';

export function Home() {
  const { projects, projectsError } = useLive();
  const router = useRouter();
  const setup = useSetupReport();
  const nowMs = useNow(15_000);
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
  if (shows !== 'inbox' || !projects) return <State kind="loading" text="Loading the inbox…" layout="rows" />;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Inbox, all projects</h1>
      <section aria-label="Inbox" className="w-full max-w-3xl">
        {inbox.error && <State kind="error" text={inbox.error} />}
        {inbox.sources ? (
          <InboxList inbox={inboxOf(inbox.sources, nowMs)} needsYou={needsYouTotal(projects)} now={nowMs} doneLimit={3} />
        ) : (
          !inbox.error && <State kind="loading" text="Loading the inbox…" layout="rows" />
        )}
      </section>
      <ProjectsSection projects={projects} nowMs={nowMs} />
    </div>
  );
}
