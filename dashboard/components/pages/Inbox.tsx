'use client';

// A project's home: what waits for you there, what the agents are doing, and what finished lately.

import Link from 'next/link';
import { inboxOf } from '../../lib/inbox';
import { needsYouTotal } from '../../lib/nav';
import { tasksHref } from '../../lib/route';
import { InboxList } from '../home/InboxList';
import { useProjects } from '../LiveProvider';
import { State } from '../State';
import { useInbox } from '../useInbox';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';

export function Inbox() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const projects = useProjects();
  const now = useNow(30_000);
  const { sources, error } = useInbox(project ? [project] : null);

  if (!project) return <State kind="loading" layout="rows" />;
  if (error && !sources) return <State kind="error" text={error} />;
  if (!sources) return <State kind="loading" text="Loading the inbox…" layout="rows" />;

  const pipeline = projects?.find((p) => p.id === project)?.pipeline;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
      <h1 className="sr-only">Inbox for {project}</h1>
      {error && <State kind="error" text={error} />}
      <InboxList inbox={inboxOf(sources, now)} needsYou={needsYouTotal(projects, project)} showProject={false} now={now} />
      <p className="px-2.5 text-xs text-faint">
        Everything else is in{' '}
        <Link href={tasksHref(project)} className="text-dim underline underline-offset-2 hover:text-ink">
          Tasks
        </Link>
        {pipeline === false ? '. Tasks are off for this project: Masna only judges its pull requests.' : '.'}
      </p>
    </div>
  );
}
