import type { PrComment } from './types.ts';

/** Marks Masna's replies to PR comments, so they are never read back as feedback. */
export const REPLY_MARKER = '<!-- masna:reply -->';

/** Words a comment can be made of and still only be a thank-you or an approval: no fix to make. */
const ACK_WORDS = new Set([
  'lgtm', 'looks', 'look', 'good', 'great', 'fine', 'to', 'me', 'thanks', 'thank', 'you', 'thx', 'ty', 'tysm', 'much', 'so', 'very',
  'nice', 'work', 'job', 'one', 'catch', 'awesome', 'perfect', 'cool', 'ship', 'it', 'approved', 'approve', 'ok', 'okay', 'yes',
  'yep', 'done', 'agreed', 'agree', 'love', 'this', 'amazing', 'excellent', 'well', 'neat', 'sweet', '+1', 'شكرا', 'شكراً', 'ممتاز', 'تمام',
]);

/**
 * A comment that only thanks or approves ("LGTM", "thanks!", an emoji): Masna does not start a fix
 * round for it and does not reply to it.
 */
export function isAcknowledgement(body: string): boolean {
  const text = body.replace(/<!--[\s\S]*?-->/g, '').trim().toLowerCase();
  if (!text) return true;
  const words = text.match(/[\p{L}\p{N}+]+/gu) ?? [];
  if (!words.length) return true; // emoji or punctuation only
  return words.length <= 8 && words.every((w) => ACK_WORDS.has(w));
}

/**
 * Whose comments Masna acts on. With PRs scoped to yours (a solo developer, the default), only your own
 * comments count; collaborators' comments are left alone. Otherwise, anyone who can write to the repository.
 */
export async function feedbackFromPeople(
  all: PrComment[],
  o: { scope: 'mine' | 'all'; you: string | null; owner?: string; canWrite: (login: string) => Promise<boolean>; skipped?: (others: PrComment[]) => void },
): Promise<PrComment[]> {
  if (o.scope === 'mine') {
    // The repository's owner counts as you: it is often your other account. An organization cannot comment.
    const yours = new Set([o.you, o.owner].flatMap((x) => (x ? [x.toLowerCase()] : [])));
    o.skipped?.(all.filter((c) => !yours.has(c.author.toLowerCase())));
    return all.filter((c) => yours.has(c.author.toLowerCase()));
  }
  const writers = new Map<string, boolean>();
  for (const a of new Set(all.map((c) => c.author))) writers.set(a, await o.canWrite(a));
  return all.filter((c) => writers.get(c.author));
}

/** The numeric id of an inline review comment, which GitHub can reply to in its thread; null for the others. */
export function threadId(c: Pick<PrComment, 'id'>): number | null {
  return /^c\d+$/.test(c.id) ? Number(c.id.slice(1)) : null;
}

/** One line quoting a comment, for a reply in the PR's conversation. */
export function quoteLine(c: PrComment): string {
  const first = c.body.replace(/<!--[\s\S]*?-->/g, '').trim().split('\n')[0].slice(0, 140);
  const where = c.file ? ` on \`${c.file}${c.line ? `:${c.line}` : ''}\`` : '';
  const what = c.id.startsWith('r') ? 'review' : 'comment';
  return `@${c.author}'s ${c.url ? `[${what}](${c.url})` : what}${where}: “${first}”`;
}

/** What Masna did about one comment, for its reply once the fix is pushed. */
export interface CommentOutcome {
  comment: PrComment;
  /** The fix agent's note on this comment, if it gave one. */
  note?: string;
}

/** The reply once a fix is pushed: what changed, with the commit. */
export function doneReply(o: { outcomes: CommentOutcome[]; commit: string; commitLink: string; files: string[]; draft: boolean; thread: boolean }): string {
  const short = `[\`${o.commit.slice(0, 7)}\`](${o.commitLink})`;
  const files = o.files.length
    ? `Files changed: ${o.files.slice(0, 8).map((f) => `\`${f}\``).join(', ')}${o.files.length > 8 ? ` and ${o.files.length - 8} more` : ''}.`
    : '';
  const lines = [REPLY_MARKER];
  if (o.thread) {
    const note = o.outcomes[0]?.note;
    lines.push(o.files.length
      ? `Masna pushed a fix for this in ${short} and resolved this thread. Reopen it if the fix is not right.`
      : `Masna looked at this; the PR is at ${short} with no code change for it, so the thread stays open.`);
    if (note) lines.push('', note);
  } else {
    lines.push(o.files.length ? `Masna pushed a fix for these in ${short}:` : `Masna looked at these; the PR is at ${short} with no code change for them:`, '');
    for (const x of o.outcomes) lines.push(`- ${quoteLine(x.comment)}${x.note ? `\n  ${x.note}` : ''}`);
  }
  if (files) lines.push('', files);
  if (o.draft) lines.push('', "Masna's own review still has blocking findings, so the PR is a draft until that is sorted out.");
  return lines.join('\n');
}

/** The reply when Masna picks comments up, before the fix. */
export function pickedUpReply(comments: PrComment[], thread: boolean): string {
  if (thread) return `${REPLY_MARKER}\nMasna is working on this. It will reply here with the commit once the fix is pushed.`;
  return [
    REPLY_MARKER,
    `Masna is working on ${comments.length === 1 ? 'this comment' : 'these comments'}:`,
    '',
    ...comments.map((c) => `- ${quoteLine(c)}`),
    '',
    'It will reply here with the commit once the fix is pushed.',
  ].join('\n');
}
