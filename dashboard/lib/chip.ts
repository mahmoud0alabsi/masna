// The small chips that state one fact about a task or a PR. A chip's colour says who acts or how
// it went, and the chip always carries its word, so the colour is never the only signal.

import type { Tone } from './projects.ts';

export type ChipTone = 'you' | 'agent' | 'masna' | 'ok' | 'bad' | 'neutral';

/** Shape and type shared by every chip: 20px tall, 6px corners, 12px text. */
export const CHIP_BASE = 'inline-flex h-5 shrink-0 items-center gap-1 rounded-sm px-[7px] text-xs leading-5 font-medium whitespace-nowrap';

/** Tint and text per tone. The neutral chip has a hairline, since its fill is close to the panel. */
export const CHIP_TONE: Record<ChipTone, string> = {
  you: 'bg-you-bg text-you',
  agent: 'bg-agent-bg text-agent',
  masna: 'bg-masna-bg text-masna',
  ok: 'bg-ok-bg text-ok',
  bad: 'bg-bad-bg text-bad',
  neutral: 'bg-sunk text-dim ring-1 ring-inset ring-line',
};

export function chipClass(tone: ChipTone = 'neutral'): string {
  return `${CHIP_BASE} ${CHIP_TONE[tone] ?? CHIP_TONE.neutral}`;
}

const FROM_TONE: Record<Tone, ChipTone> = { needs: 'you', stuck: 'bad', done: 'ok', working: 'masna', idle: 'neutral' };

/** The chip for a status tone: waiting for you, stuck, done, Masna working, or nothing happening. */
export function toneChip(tone: Tone): ChipTone {
  return FROM_TONE[tone] ?? 'neutral';
}

/** The chip for a risk tier. An unknown tier stays neutral instead of borrowing a meaning. */
export function riskChip(tier: string | null | undefined): ChipTone {
  return tier === 'high' ? 'bad' : tier === 'medium' ? 'you' : tier === 'low' ? 'ok' : 'neutral';
}

/** A pill tab outside a Radix tab list (a filter, a section link): the same look as the task tabs. */
const PILL_TAB_BASE = 'inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-[7px] px-[11px] text-[13px] font-medium whitespace-nowrap';
const PILL_TAB_ON = 'bg-sunk text-ink ring-1 ring-line ring-inset';

export function pillTab(on: boolean): string {
  return `${PILL_TAB_BASE} ${on ? PILL_TAB_ON : 'text-dim hover:text-ink'}`;
}

/** The same, for a toggle that marks itself with data-state="on". Written out so Tailwind sees each class. */
export const PILL_TAB = `${PILL_TAB_BASE} bg-transparent text-dim hover:bg-transparent hover:text-ink data-[state=on]:bg-sunk data-[state=on]:text-ink data-[state=on]:ring-1 data-[state=on]:ring-line data-[state=on]:ring-inset`;
