// The "Connections" row of a project's settings: what the project is connected to, and whether
// every connection works. Read from the setup report Masna already makes (the same checks as
// `masna doctor`), so the row never says "connected" on its own judgement.

import type { SetupReport } from '@api/types.ts';

export interface ConnectionProblem {
  /** What is not connected: GitHub, Linear, the GitHub board, Docker, the agents' sign-in. */
  what: string;
  /** What is wrong, in the check's own words. */
  line: string;
  /** The settings section that fixes it. */
  href: string;
}

export interface ConnectionSummary {
  ok: boolean;
  /** "All connected", or how many are not. */
  label: string;
  /** "GitHub bot masna-bot, Linear team PER, Docker." */
  detail: string;
  problems: ConnectionProblem[];
}

export interface ConnectionFacts {
  /** The bot's name when Masna acts through its GitHub App; null when it uses tokens. */
  bot: string | null;
  linearTeam: string | null;
  board: boolean;
}

/**
 * The checks that are connections, with the name to show and where each is fixed. `own` marks a
 * project's own check. `off`: without its key the connection is only advice in setup (tasks started
 * here still run), but it is still not connected, so the row says so.
 */
const CHECKS: { id: string; own: boolean; what: string; href: (project: string) => string; off?: true }[] = [
  { id: 'github-app', own: false, what: 'GitHub bot', href: () => '/settings#github' },
  { id: 'github-access', own: true, what: 'GitHub', href: (p) => `/p/${encodeURIComponent(p)}/settings#github` },
  { id: 'linear-key', own: true, what: 'Linear', href: () => '/settings#credentials', off: true },
  { id: 'board-token', own: true, what: 'GitHub board', href: () => '/settings#credentials', off: true },
  { id: 'docker', own: false, what: 'Docker', href: () => '/settings#computer' },
  { id: 'agent-credential', own: false, what: 'Agent sign-in', href: () => '/settings#agents' },
];

/** The first clause of a check's sentence: what is wrong, without the how-to that follows the colon. */
const short = (line: string) => line.split(/: |\. /)[0].replace(/\.$/, '');

export function connectionSummary(report: SetupReport, project: string, facts: ConnectionFacts): ConnectionSummary {
  const problems: ConnectionProblem[] = [];
  for (const c of CHECKS) {
    const failing = report.checks.filter((x) => x.id === c.id && x.project === (c.own ? project : '-') && (x.status === 'fix' || (c.off === true && x.status === 'warn')));
    // A project that acts through tokens is not missing the bot; its own GitHub check speaks for it.
    if (c.id === 'github-app' && failing.length && report.checks.some((x) => x.id === 'github-access' && x.project === project && x.status !== 'fix')) continue;
    for (const f of failing) problems.push({ what: c.what, line: short(f.brief ?? f.line), href: c.href(project) });
  }
  const parts = [facts.bot ? `GitHub bot ${facts.bot}` : 'GitHub by token', facts.linearTeam ? `Linear team ${facts.linearTeam}` : null, facts.board ? 'GitHub board' : null, 'Docker'].filter(Boolean);
  const names = [...new Set(problems.map((p) => p.what))];
  return {
    ok: problems.length === 0,
    label: problems.length === 0 ? 'All connected' : `${names.length} not connected`,
    detail: `${parts.join(', ')}.`,
    problems,
  };
}
