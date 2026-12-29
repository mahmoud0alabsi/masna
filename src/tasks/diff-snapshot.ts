// The change as it stands before its pull request exists: saved by the pipeline each time it is
// about to be reviewed, so the dashboard can show it. The working copy itself is never read for a
// page: agents write to it and it is thrown away.

export interface DiffSnapshot {
  at: string;
  /** As git writes it, against the commit the task started from. */
  patch: string;
  /** The same with every unchanged line, for showing more around a change; absent when too big. */
  full?: string;
  truncated?: boolean;
}

export const diffSnapshotKey = (taskId: number) => `diff_snapshot:${taskId}`;

/** The most of a patch that is kept. */
export const SNAPSHOT_MAX = 4 * 1024 * 1024;

export function snapshotOf(patch: string, full: string | null, at: string): DiffSnapshot {
  const cut = patch.length > SNAPSHOT_MAX;
  return { at, patch: cut ? patch.slice(0, SNAPSHOT_MAX) : patch, ...(full && full.length <= SNAPSHOT_MAX ? { full } : {}), ...(cut ? { truncated: true } : {}) };
}

export const parseSnapshot = (raw: string | null | undefined): DiffSnapshot | null => (raw ? (JSON.parse(raw) as DiffSnapshot) : null);
