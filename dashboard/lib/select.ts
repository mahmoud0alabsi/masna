// The rules of the select menu (components/ui/select.tsx) that need no browser: how the options
// fall into groups, which label the closed field shows, and how an empty value is carried.

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  /** A second, quieter line under the label in the menu. */
  hint?: string;
  disabled?: boolean;
  /** Options that name the same group sit together under it as a heading. */
  group?: string;
}

export interface OptionGroup<T extends string = string> {
  /** Absent for options that belong to no group. */
  label?: string;
  options: SelectOption<T>[];
}

/**
 * The options as the menu lists them: in the order given, with each run of options that name the
 * same group under one heading. A group named again later joins its first run, so a heading is
 * never shown twice.
 */
export function groupOptions<T extends string>(options: readonly SelectOption<T>[]): OptionGroup<T>[] {
  const out: OptionGroup<T>[] = [];
  const named = new Map<string, OptionGroup<T>>();
  for (const o of options) {
    if (o.group) {
      let g = named.get(o.group);
      if (!g) {
        g = { label: o.group, options: [] };
        named.set(o.group, g);
        out.push(g);
      }
      g.options.push(o);
      continue;
    }
    const last = out[out.length - 1];
    if (last && !last.label) last.options.push(o);
    else out.push({ options: [o] });
  }
  return out;
}

/** The label of the chosen option, or null when the value is none of them. */
export function optionLabel<T extends string>(options: readonly SelectOption<T>[], value: string | null | undefined): string | null {
  return options.find((o) => o.value === value)?.label ?? null;
}

// The menu underneath keeps the empty string for "nothing chosen", so an option whose own value
// is empty ("the default", "inherit") travels under another name and is turned back on the way out.
const EMPTY = '\u0000empty';

export function toMenuValue(value: string): string {
  return value === '' ? EMPTY : value;
}

export function fromMenuValue(value: string): string {
  return value === EMPTY ? '' : value;
}
