'use client';
import type { Stage } from '../lib/pipeline';
import { STATE_WORDS as WORD } from '../lib/pipeline';

/** "Build now, 3 of 8 done": the bar's state in words, for screen readers and the mini bar's label. */
export function pipelineSummary(stages: Stage[]): string {
  const at = stages.find((s) => s.state === 'now' || s.state === 'needs' || s.state === 'stuck');
  const done = stages.filter((s) => s.state === 'done').length;
  return `${at ? `${at.title} ${WORD[at.state]}, ` : ''}${done} of ${stages.length} done`;
}
