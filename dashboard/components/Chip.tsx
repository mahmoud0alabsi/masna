import type { ReactNode } from 'react';
import { chipClass, type ChipTone } from '../lib/chip';

/** One fact in two or three words, coloured by who acts or how it went. The word is the signal. */
export function Chip({ tone = 'neutral', className = '', children }: { tone?: ChipTone; className?: string; children: ReactNode }) {
  return <span className={`${chipClass(tone)} ${className}`}>{children}</span>;
}
