// The policy's risk level on a changed file. Low stays unmarked in the file list, so the others stand out.

import type { FileRisk } from '@api/types.ts';

export function RiskBadge({ risk, low = false }: { risk?: FileRisk; /** Label low risk too. */ low?: boolean }) {
  if (!risk || (risk.level === 'low' && !low)) return null;
  const [text, look] = risk.noRule
    ? ['No rule', 'border border-dashed border-bad text-bad']
    : risk.level === 'high'
      ? ['High', 'bg-bad-bg text-bad']
      : risk.level === 'medium'
        ? ['Med', 'bg-you-bg text-you']
        : ['Low', 'bg-sunk text-dim ring-1 ring-line ring-inset'];
  return (
    <span title={risk.why} className={`shrink-0 rounded-sm px-[5px] font-sans text-[10px] leading-[15px] font-semibold ${look}`}>
      {text}
      <span className="sr-only"> risk</span>
    </span>
  );
}
