// The first useful error lines in a GitHub Actions job log, so the dashboard can say why CI failed
// ("npm ci can only install packages when package.json and package-lock.json are in sync") instead
// of only that it did. Pure, so it is unit-tested; the GitHub host fetches the log.

const STAMP = /^﻿?\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;
/** Lines that say a step failed without saying why. */
const NOISE = /^(process completed with exit code \d+\.?|code [A-Z0-9_]+|errno -?\d+|a complete log of this run can be found in.*|usage:?|options:?)$/i;
const PREFIX = /^(##\[error\]|npm (error|ERR!)|error:|Error:|\[error\]|ERROR:?)\s*/;

/** Lines of the step named `step` (or of the whole log when it is not found), without timestamps and colours. */
function stepLines(log: string, step: string | undefined): string[] {
  const lines = log.split(/\r?\n/).map((l) => l.replace(STAMP, '').replace(ANSI, ''));
  if (!step) return lines;
  const name = step.replace(/^Run /, '').trim();
  const start = lines.findIndex((l) => l.startsWith('##[group]Run ') && l.slice(13).trim() === name);
  if (start < 0) return lines;
  // The step's command sits in its group; its output follows the group's end, up to the next step.
  const close = lines.indexOf('##[endgroup]', start);
  const end = close < 0 ? -1 : lines.findIndex((l, i) => i > close && l.startsWith('##[group]'));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/** Up to two error lines joined, at most `max` characters; null when the log says nothing useful. */
export function firstError(log: string, step?: string, max = 220): string | null {
  const found: string[] = [];
  for (const raw of stepLines(log, step)) {
    if (raw.startsWith('##[group]') || !/error|ERR!|failed|fatal/i.test(raw)) continue;
    const text = raw.replace(PREFIX, '').replace(PREFIX, '').trim();
    if (text.length < 8 || NOISE.test(text) || found.includes(text)) continue;
    found.push(text);
    if (found.length === 2) break;
  }
  if (!found.length) return null;
  const out = found.join(' ').replace(/\s+/g, ' ');
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}…` : out;
}

/**
 * The failed step's log in at most `lines` lines, without timestamps and colours: the whole step when it
 * fits, else its start and its end (an error often comes first and a long usage text or stack after it).
 */
export function logTail(log: string, step: string | undefined, lines: number): string {
  const all = stepLines(log, step).filter((l) => l.trim() && l !== '##[endgroup]');
  if (all.length <= lines) return all.join('\n');
  const head = Math.floor(lines / 3);
  return [...all.slice(0, head), `… ${all.length - lines} lines left out …`, ...all.slice(-(lines - head))].join('\n');
}
