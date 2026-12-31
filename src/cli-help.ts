// The masna command's help. `masna --help` is one screen: the commands, grouped, one line each.
// `masna <command> --help` (or `masna help <command>`) gives that command's usage and flags, cut
// from the full reference below, which `masna help all` prints whole.
import { out, type Colors } from './ui.ts';

/** Every command, usage and flag; the source of each command's own help. */
export const FULL_HELP = `masna — Masna (مصنع), the software factory on your own machine

  masna --version                     Which Masna this is

Setup:
  masna setup [--yes] [--repo owner/name] [--stack STACK] [--skip-github]
        Walks you from a fresh clone to a running Masna, asking only what it needs. Safe to run
        again. --yes (or no terminal) asks nothing and prints what is left to do.
  masna env set <NAME>                Store a secret in $MASNA_HOME/.env: typed with echo off, or piped in
  masna env unset <NAME> | env list   Remove one / list the names set there (never the values)
  masna init [--deployment individual|team]
        individual: one person's machine. SQLite in $MASNA_HOME, dashboard on localhost, polling.
        team:       shared service. Needs MASNA_DATABASE_URL (Postgres), a dashboard password
                    and a webhook secret.
  masna project add <id> --repo owner/name [--token-env VAR] [--api-url URL]
                           [--policy-path .masna/policy.yml] [--local-policy FILE]
                           [--mode observe|advisory|enforce] [--write-token-env VAR] [--advisory-channel comment|check_run]
  masna project set <id> [same flags as add, except --repo]
  masna project list
  Pipeline flags for project set (phase 2):
        --pipeline on|off --push-token-env VAR
        [--base-branch NAME]       where tasks start and merge ("default" goes back to GitHub's default branch)
        [--install-before-plan on|off]  install dependencies before the planner reads the code (default off)
        [--tasks-at-once N]        how many of its tasks build at once (default 1)
        [--linear-team KEY --linear-key-env VAR [--linear-label masna]]
        [--linear-issues mine|all]                          whose issues become tasks (default mine)
        [--linear-restart on|off]                           start a new task when a finished one's issue is reopened (default off)
        [--linear-sub-issues on|off]                        plan an issue's sub-issues with it and move them along (default off)
        [--board-restart on|off]                            start a new task when a finished card goes back to the pickup column (default off)
        [--linear-state STATE=STATUS ...]                   your team's name for a Masna state, e.g. plan_review=Todo (STATE=default clears it)
        [--board PROJECT-URL|off [--board-token-env VAR]]   tasks from a GitHub Projects board instead of Linear
        [--agent claude-code|codex|opencode] [--reviewer claude-code|codex|opencode]
        [--agent-credential-env VAR] [--reviewer-credential-env VAR] [--agent-timeout MIN]
        [--stack node|python|go|java|rust|dotnet|ruby|php]   toolchain the agents and tests run with (default node)
        [--base-image IMAGE:TAG]   or your own pinned Debian/Ubuntu image; Masna adds its layer on top
  Workflow flags for project set (a preset plus your changes; refused while tasks are on their way to a PR):
        [--workflow standard|careful|fast|review-only] [--workflow-reset]
        [--plan write|task|off]   an agent writes a plan you approve, your task is the plan, or no plan
        [--plan-approval always|skip-low-risk] [--review off|single|debate] [--challenger claude-code|codex|opencode|none]
        [--fix-rounds 0-5] [--block-at P3|P4|P5] [--screenshots on|off] [--local-ci on|off] [--fix-pr-comments on|off] [--ci-fix-rounds 0-5] [--review-tests 0-10] [--fix-own-pr-ci on|off]
        [--test-first off|same-agent|separate|hidden] [--test-approval on|off] [--guard-tests on|off] [--specialists-every-round on|off]
        [--build-tasks on|off] [--review-own-prs on|off] [--max-review-lines N|none]
        [--model STEP=MODEL ...]   model per agent step: default, plan, tests, build, review, specialists, challenge,
                                   fix, pr_comments, ci_fix or conflict, e.g. --model plan=claude-opus-5-5 (STEP=preset clears it)
        any setting can be given as "preset" to go back to the preset's value
  Enforce flags for project set (phase 3; needs the identity's env vars set):
        [--enforce-style gate|reviews] [--identity app|token] [--app-id-env VAR --app-key-env VAR]
        [--enforce-token-env VAR] [--merge-method squash|merge|rebase] [--ci-check NAME ...]
        [--delete-branch on|off]   delete a PR's branch after it merges (each PR can override it on its page)
        [--github-login NAME]      your username on this repository ("" goes back to Masna's)
  masna github-app create [--org ORG] [--app-name NAME] [--api-url URL]
                                        Give Masna its own GitHub identity: creates a GitHub App in
                                        your browser, keeps its key in the Masna home. Every read, comment,
                                        push, PR and merge then shows as the App's bot, for every project.
  masna github-app status             Which App Masna uses, and whether it is installed on each project's repo
  masna agent stacks                  List the predefined stacks and which projects use each
  masna agent build-image             Build the images the coding agents run in, one per stack in use
  masna agent login                   Sign the agents in to Claude from their image and save the token (no Claude Code needed here)
  masna doctor                        Check everything from scratch: Node, Docker, credentials, the GitHub App,
                                        projects, the pipeline and enforce. --json gives each check an id and its fix
  masna enforce <project>             Show each tier: graduated?, auto or person, drop-backs, kill switch
  masna enforce <project> --auto low|medium [--force]   Let a graduated tier auto-merge (--force: before graduating; recorded)
  masna enforce <project> --human low|medium            Send a tier back to needing a person
  masna kill on|off [<project>]       Stop (or resume) all auto-merging; no project = every project
  masna policy check <file>            Validate a policy file
  masna policy suggest <project>       Print a starter .masna/policy.yml, with install and test commands guessed from the repo

Run:
  masna serve [--port 4600] [--host 127.0.0.1] [--poll 60]
        Dashboard + webhook endpoint (/webhook/github) + job worker + poller.
  masna open [--port 4600]            Sign your browser in to the dashboard: prints a link and opens it
  masna gate <project> <pr> [<pr>...]  Evaluate PRs now and record decisions
  masna scan <project> [--state open|merged] [--limit N]
  masna sync <project>                 Record what actually happened to judged PRs
  masna report [<project>]             Calibration report and graduation check
  masna cost [<project>] [--month YYYY-MM]  Model spend this month (or that month), per project, kind and task
  masna reverts [<project>]            Merges watched after landing: clean, re-run, reverted or reported
  masna ledger verify                  Check the event log hash chain

Tasks (a written task becomes a reviewed pull request):
  masna task new <project> <title> [--body TEXT] [--test-first MODE] [--plan MODE]
  masna task list [project]
  masna task show|approve|retry|cancel <task>
  masna task pause|resume <task>              hold a task, and carry on where it was held
  masna task back-to-plan <task>              drop the build and go back to the plan
  masna task cancel <task> [--keep-status]    end a task; --keep-status leaves the Linear issue or board card where it is
  masna task revise <task> <notes>
  masna task note <task> <note> [--stop]     tell the agent working now; --stop interrupts it
  masna task tests|tests-approve <task>
  masna task tests-revise <task> <notes>
  masna check <repo-dir> <branch> [<branch>...] [--base main]
        Judge local branches before opening a PR (not recorded; CI assumed green)

Common flags:  --json   machine-readable output

Environment:
  MASNA_HOME                 Masna's folder (default ~/.masna, or ./.masna if there is one): masna.yml, ledger.db, workspaces/
  MASNA_IN_CONTAINER         Set to 1 by the Docker image (listens on 0.0.0.0 inside it; doctor checks the home path)
  MASNA_DEPLOYMENT           Overrides deployment in masna.yml (individual|team)
  MASNA_DATABASE_URL         postgres://… shared team database (otherwise SQLite at MASNA_DB)
  MASNA_DB                   SQLite file (default $MASNA_HOME/ledger.db)
  MASNA_DASHBOARD_PASSWORD   Dashboard login (required for team, or when not on localhost)
  MASNA_WEBHOOK_SECRET       GitHub webhook secret (required for team; webhooks off without it)
  MASNA_PUBLIC_URL           Public dashboard URL, used for links in PR comments and secure cookies
  <token_env>                Read-only token per project (GitHub App installation token or CI secret)
  <write_token_env>          Advisory-mode token per project (may comment / create check runs)
  MASNA_USER                 Email you approve plans as (default: git config user.email)
  MASNA_NO_UPDATE_CHECK      1: never check npm for a newer Masna (serve and doctor check once a day)
  MASNA_ANTHROPIC_API_KEY    Team API key for the optional AI classifier (MASNA_LLM_MODEL to override)
`;

/** The one-screen overview: [group, [command, what it does][]]. */
export const OVERVIEW: [string, [string, string][]][] = [
  ['Get started', [
    ['setup', 'Set Masna up from scratch (safe to run again)'],
    ['doctor', 'Check everything and say what to fix'],
    ['serve', 'Start the dashboard and the worker'],
    ['open', 'Sign your browser in to the dashboard'],
  ]],
  ['Work', [
    ['task', 'New, list, show, approve, revise, retry or cancel tasks'],
    ['check', 'Judge local branches before opening a PR'],
    ['gate, scan, sync', 'Judge PRs and record what happened to them'],
  ]],
  ['Configure', [
    ['project', 'Add, change or list projects'],
    ['env', 'Store secrets in the Masna home\'s .env'],
    ['github-app', 'Give Masna its own GitHub identity'],
    ['agent', 'Agent images, stacks and sign-in'],
    ['policy', 'Check or suggest a repo\'s .masna/policy.yml'],
    ['enforce, kill', 'Auto-merge per risk tier, and the stop switch'],
    ['init', 'Create masna.yml (setup does this for you)'],
  ]],
  ['Reports', [
    ['report', 'How the gate\'s calls held up, and graduation'],
    ['cost', 'Model spend per project, kind and task'],
    ['reverts', 'Merges watched after landing'],
    ['ledger', 'Check the event log\'s hash chain'],
  ]],
];

/** Every command name the CLI knows, for "did you mean". */
export const COMMANDS = [
  'setup', 'doctor', 'serve', 'open', 'task', 'check', 'gate', 'scan', 'sync', 'project', 'env', 'github-app', 'agent',
  'policy', 'enforce', 'kill', 'init', 'report', 'cost', 'reverts', 'ledger', 'help', 'version',
] as const;

export function shortHelp(c: Colors = out): string {
  const width = Math.max(...OVERVIEW.flatMap(([, rows]) => rows.map(([name]) => name.length))) + 3;
  const lines = [`${c.bold('masna')} — Masna (مصنع), the software factory on your own machine`, ''];
  for (const [group, rows] of OVERVIEW) {
    lines.push(c.bold(group));
    for (const [name, what] of rows) lines.push(`  ${c.cyan(name.padEnd(width))}${what}`);
    lines.push('');
  }
  lines.push(`Run ${c.cyan('masna <command> --help')} for its flags, ${c.cyan('masna help all')} for everything.`);
  lines.push(`Common flags: --json (machine-readable output), --version.`);
  return lines.join('\n');
}

/**
 * One command's part of FULL_HELP: its usage lines and everything indented under them (like the
 * pipeline and workflow flags under `project set`). Null for a command it does not know.
 */
export function commandHelp(command: string, c: Colors = out): string | null {
  if (command === 'environment' || command === 'env-vars') {
    const at = FULL_HELP.indexOf('Environment:');
    return at === -1 ? null : FULL_HELP.slice(at).trimEnd();
  }
  const lines = FULL_HELP.split('\n');
  const picked: string[] = [];
  let inside = false;
  for (const line of lines) {
    const start = /^  masna ([a-z-]+)/.exec(line);
    if (start) inside = start[1] === command;
    else if (!/^\s{3,}|^  [A-Z][a-z]+ flags/.test(line)) inside = false; // a section header or a blank line
    if (inside) picked.push(line);
  }
  if (!picked.length) return null;
  const usage = picked.map((l) => (/^  masna /.test(l) ? c.bold(l) : l)).join('\n');
  return `${usage}\n\nCommon flags: --json (machine-readable output). ${c.dim('Everything: masna help all')}`;
}
