import type { ProjectSummary } from '@api/types.ts';
import { projectStatus } from '../../lib/projects';

/** The kill-switch time in the viewer's own clock. */
export const localTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

export const statusOf = (p: ProjectSummary) => projectStatus(p, localTime);
