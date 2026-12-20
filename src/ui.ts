// How the masna command looks on a terminal: colours, symbols and the error format.
// Colour only when a person is reading: the stream is a terminal, TERM is not "dumb" and NO_COLOR is
// not set (FORCE_COLOR turns it on anyway). Piped output, --json and coding agents get plain text.
import pc from 'picocolors';

export type Colors = ReturnType<typeof pc.createColors>;

interface Stream {
  isTTY?: boolean;
}

export function colorWanted(stream: Stream, env: NodeJS.ProcessEnv = process.env): boolean {
  if ('NO_COLOR' in env && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '0') return true;
  return Boolean(stream.isTTY) && env.TERM !== 'dumb';
}

export const colors = (on: boolean): Colors => pc.createColors(on);
/** No colour at all: for tests and anything that is not a terminal. */
export const plain: Colors = colors(false);
/** For stdout and stderr, decided once at start. */
export const out: Colors = colors(colorWanted(process.stdout));
export const err: Colors = colors(colorWanted(process.stderr));

export const SYMBOL = { ok: '✓', fix: '✗', warn: '!', hint: '→' } as const;

/** "✗ problem" in red, then any further lines (usage, what to do) dimmed. */
export function errorText(message: string, c: Colors = err): string {
  const [first, ...more] = message.split('\n');
  return [c.red(`${SYMBOL.fix} ${first}`), ...more.map((l) => c.dim(l))].join('\n');
}

/** "! note" in yellow, for warnings on stderr. */
export function warningText(message: string, c: Colors = err): string {
  return c.yellow(`${SYMBOL.warn} ${message}`);
}

/** Edit distance (a swap of two neighbours counts as one), for "did you mean". */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The closest known word, when it is close enough to be a typo. */
export function didYouMean(word: string, known: readonly string[]): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const k of known) {
    const dd = distance(word.toLowerCase(), k);
    if (dd < bestD) [best, bestD] = [k, dd];
  }
  return best && bestD <= Math.max(1, Math.floor(best.length / 3)) ? best : null;
}
