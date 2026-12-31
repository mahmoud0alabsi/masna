// The words around "What's new": what the card says and how a release line reads.

import type { ReleaseNotes } from '@api/types.ts';

export const CHANGELOG_URL = 'https://mahmoud0alabsi.github.io/masna/changelog';

/** "New in 0.8.0", or how many releases arrived since the person last looked. */
export const cardTitle = (unseen: ReleaseNotes[]): string => `New in ${unseen[0].version}`;
export const cardNote = (unseen: ReleaseNotes[]): string => (unseen.length > 1 ? `${unseen.length} releases to catch up on` : unseen[0].title || 'See what changed');

const fullDate = (iso: string): string =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';

/** "Masna 0.8.0 · 29 December 2026" */
export const releaseLine = (r: ReleaseNotes): string => [`Masna ${r.version}`, fullDate(r.date)].filter(Boolean).join(' · ');

/** A note's text split into plain and `code` parts. */
export const codeParts = (text: string): { code: boolean; text: string }[] =>
  text
    .split('`')
    .map((t, i) => ({ code: i % 2 === 1, text: t }))
    .filter((p) => p.text);
