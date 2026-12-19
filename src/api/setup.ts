// GET /api/setup: the setup checks for the dashboard's Get started card. The same checks as
// `masna doctor`, minus enforce. They read Docker and GitHub, so the answer is kept for a minute;
// ?refresh=1 (the card's Check again) and any change to masna.yml run them again.

import type { FactoryConfig } from '../config.ts';
import type { SetupReport } from '../setup/checks.ts';
import { runSetupChecks } from '../setup/probe.ts';

const KEEP_MS = 60_000;
let last: { at: number; key: string; report: Promise<SetupReport> } | null = null;

export function setupView(cfg: FactoryConfig, o: { refresh?: boolean; now?: number; run?: (cfg: FactoryConfig) => Promise<SetupReport> } = {}): Promise<SetupReport> {
  const now = o.now ?? Date.now();
  // A change on the Settings pages (a project, the App) shows at once, not after a minute.
  const key = JSON.stringify([cfg.deployment, cfg.githubApp ?? null, cfg.projects]);
  if (!o.refresh && last && last.key === key && now - last.at < KEEP_MS) return last.report;
  const report = (o.run ?? ((c) => runSetupChecks(c)))(cfg).catch((e: Error) => {
    last = null;
    throw e;
  });
  last = { at: now, key, report };
  return report;
}

/** Forget the kept answer (tests, and after a settings change). */
export function forgetSetup(): void {
  last = null;
}
