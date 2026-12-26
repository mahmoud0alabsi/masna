'use client';

// A segmented switch: a few choices side by side on a sunk track, the chosen one raised.
// Arrow keys are not needed: each choice is a button, reached with Tab and pressed with Space.

export interface SegOption<T extends string> {
  value: T;
  label: string;
}

export function Seg<T extends string>({ value, options, onChange, label, role = 'group' }: { value: T; options: SegOption<T>[]; onChange: (v: T) => void; label: string; role?: 'group' | 'radiogroup' }) {
  const radio = role === 'radiogroup';
  return (
    <div role={role} aria-label={label} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-md bg-sunk p-0.5 ring-1 ring-inset ring-line">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            {...(radio ? { role: 'radio', 'aria-checked': on } : { 'aria-pressed': on })}
            onClick={() => onChange(o.value)}
            className={`rounded-sm px-[11px] py-[3px] text-[13px] font-medium whitespace-nowrap ${on ? 'bg-panel text-ink ring-1 ring-line-2' : 'text-dim hover:text-ink'}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
