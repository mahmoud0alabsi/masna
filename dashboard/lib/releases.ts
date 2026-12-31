// The words around "What's new": what the card says and how a release line reads.

import type { ReleaseNotes } from '@api/types.ts';

export const CHANGELOG_URL = 'https://mahmoud0alabsi.github.io/masna/changelog';

/** The card's headline: what the newest release is about. */
export const cardTitle = (unseen: ReleaseNotes[]): string => unseen[0].title || 'A new version';
/** Under it: the version that arrived, or how many did since the person last looked. */
export const cardNote = (unseen: ReleaseNotes[]): string => (unseen.length > 1 ? `${unseen.length} releases to catch up on` : `New in Masna ${unseen[0].version}`);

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
