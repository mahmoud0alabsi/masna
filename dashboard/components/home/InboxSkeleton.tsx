'use client';

import { Skeleton } from '../Skeleton';
import { useSetupLeft } from './setup/useSetupLeft';

/**
 * The Inbox's placeholder. It keeps room for the one line about setup when the list will have it
 * (known from the last look at the checks), so the groups do not move down when the list arrives.
 */
export function InboxSkeleton({ notice = true, now, className }: { /** This list is an Inbox, which says what is left of setup. */ notice?: boolean; now?: boolean; className?: string }) {
  const { left } = useSetupLeft();
  return <Skeleton layout="inbox" label="Loading the inbox" notice={notice && Boolean(left?.required)} now={now} className={className} />;
}
