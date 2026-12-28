// Checking the GitHub board from the dashboard: which projects have one, and when coming back to
// the app is worth a look. The server checks every 15 seconds on its own; this is for not waiting.

import type { ProjectSummary } from '@api/types.ts';

/** The projects in view that take tasks from a GitHub board. */
export function boardsIn(projects: ProjectSummary[] | null, project: string | null): string[] {
  return (projects ?? []).filter((p) => p.board && p.pipeline && (!project || p.id === project)).map((p) => p.id);
}

export function dueOnReturn({ visible, last, now }: { visible: boolean; last: number; now: number }): boolean {
  return visible && now - last >= 5_000;
}

export function syncLabel({ busy, result }: { busy: boolean; result: { ok: boolean; note?: string; error?: string } | null }): string {
  if (busy) return 'Syncing…';
  if (!result) return 'Sync now';
  return result.ok ? (result.note ?? 'Up to date.') : 'Sync failed';
}
