// `masna setup` for a person at a terminal: arrow-key choices, a hidden token prompt and one guided
// column, drawn with @clack/prompts. Scripts, pipes, --yes and coding agents keep terminalIO's
// plain lines (src/setup/terminal.ts), so their output does not change.
import * as p from '@clack/prompts';
import { out } from '../ui.ts';
import { wrap } from './checks.ts';
import type { SayKind, WizardIO } from './wizard.ts';

/** Ctrl+C or Esc on any question stops setup; what is already saved stays saved. */
function answered<T>(value: T): Exclude<T, symbol> {
  if (p.isCancel(value)) {
    p.cancel('Setup stopped. Run masna setup again to carry on: it skips what is done.');
    process.exit(130);
  }
  return value as Exclude<T, symbol>;
}

/** Questions arrive written for a plain prompt ("…owner/name (Enter to skip): "); clack wants the bare question. */
export const bare = (q: string): string => q.replace(/[:\s]+$/, '').replace(/\s*\[[^\]]*\]$/, '').replace(/[:\s]+$/, '');

export function clackIO(base: WizardIO): WizardIO {
  const width = Math.min(process.stdout.columns || 100, 110) - 3; // clack's "│  " gutter
  // Long lines wrap inside clack's column, keeping their own indent.
  const fit = (text: string) =>
    text
      .split('\n')
      .map((l) => {
        const indent = l.length - l.trimStart().length;
        return ' '.repeat(indent) + wrap(l.trimStart(), width - indent, indent);
      })
      .join('\n');
  const say = (text: string, kind: SayKind = 'info') => {
    const t = fit(text.replace(/^\n+/, '').replace(/\n+$/, ''));
    if (!t) return;
    ({ info: p.log.message, success: p.log.success, warn: p.log.warn, step: p.log.step })[kind](t);
  };
  return {
    interactive: true,
    colors: out,
    width,
    intro: (title) => p.intro(out.inverse(` ${title} `)),
    outro: (text) => p.outro(fit(text.replace(/^\n+/, ''))),
    say,
    ask: async (q, fallback) => (answered(await p.text({ message: bare(q), placeholder: fallback || undefined, defaultValue: fallback })) ?? fallback).trim() || fallback,
    confirm: async (q, fallback) => answered(await p.confirm({ message: q, initialValue: fallback })),
    secret: async (prompt) => (answered(await p.password({ message: bare(prompt) })) ?? '').trim(),
    choose: async (q, options, fallback) => answered(await p.select({ message: bare(q), options: options.map((o) => ({ value: o.value, label: o.value, hint: o.hint })), initialValue: fallback })),
    run: (args) => {
      p.log.step(out.dim(`masna ${args.join(' ')}`));
      return base.run(args, { quiet: true });
    },
  };
}
