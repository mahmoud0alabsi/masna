# Using Masna

[Back to the README](../README.md)

## Day to day

- **Start it:** `npm run masna -- serve` (or `masna serve`). The dashboard is at
  http://127.0.0.1:4600. Without webhooks it polls GitHub every 60 seconds (`--poll` changes it).
- **New task:** Tasks, New task on the dashboard, or `masna task new web "Add a dark mode toggle" --body "..."`.
- **Approve or revise a plan:** the task's page, `masna task approve <id>`, or
  `masna task revise <id> "use the existing theme hook"`.
- **Check the tests** (when you asked to approve them): the task's page, `masna task tests <id>`, then
  `masna task tests-approve <id>` or `masna task tests-revise <id> "also cover an empty list"`. See
  [Test first](workflows.md#test-first).
- **Follow it:** the task's page shows its graph (the steps its workflow runs), every agent run with
  its cost and time, findings, and the proof of work. The Queue page shows what is running and waiting.
- **Send a pull request back:** while a task's PR waits for you, its page has **Ask agent to fix** on
  each finding and **Send back with a note** beside Approve and merge. Either starts one fix round on
  the same branch and PR: the fix agent works on what you picked or wrote, the change is tested and
  reviewed again, and the PR comes back to you. That round is yours; the workflow's own fix rounds
  start again after it. **Not a problem** sets a finding aside (and **Bring back** undoes it): it is
  recorded in the ledger, nothing is written to GitHub, and the reviewers are told not to raise it
  again. Only on PRs Masna opened, and only by the person who may approve the task's plan.
- **When it is Stuck:** fix it yourself on the PR (green CI reopens the task), press **Allow N more
  rounds** (Retry, when the rounds ran out) for as many rounds again, or **Give the agents a hint**:
  your words go to the agent that picks the task up, and the task is retried. `masna task cancel <id>`
  stops it.
- **Your own PRs:** with `review_own_prs` (the Review only workflow) Masna reviews the PRs you open and
  keeps one comment with its findings, without pushing to your branch. With `fix_own_pr_ci` it fixes
  failing CI on them.
- **Check a branch before you open a PR:** `masna check ../my-repo feature/x --base main` (nothing is recorded).
- **Stop everything:** the kill switch on the dashboard, `masna kill on`, or `MASNA_KILL_SWITCH=1`.

Limits that keep it in check: one task building per project at a time, a 20-minute timeout per agent
run (`--agent-timeout`), two tries per step, and the fix-round caps of the workflow. Worker slots
default to 4 quick jobs and 1 agent at once, each agent container with 2 CPUs and 4 GB; change them on
the factory's Settings page or in `masna.yml` (`workers: { jobs, agents, container_cpus, container_memory_gb }`).

## The dashboard

`masna serve` serves the dashboard at `/` (a Next.js app in `dashboard/`, exported to static files).
The sidebar carries the Masna logo with the project switcher below it.

- **Home:** every project as a card: what broke main, what needs you, what is running.
- **Workflow:** the project's steps as a live graph, the preset and its settings, with an editor.
- **Tasks:** the board, and each task's graph, plan, agent runs, findings and proof of work.
- **Pull requests:** every open PR, its verdict, why CI failed, and a merge box that says who acts.
- **Pipeline, Queue, Spend, Ledger:** the stages with 30-day stats, the worker slots, the month's model
  spend by task, kind, step and model, and the hash-chained event log.
- **Settings:** the project's settings, and the factory's own (GitHub identity, credentials, workers,
  kill switch, projects).
- **⌘K** (Ctrl+K): jump to any page, PR or task, or run an action. Dark, Light or System theme.
- **Keys:** `N` opens a new task, `J` and `K` move through the Inbox's list and open each item, `[` or
  Ctrl+B (⌘B) folds the sidebar. None of them fire while you type.
- The bottom of the sidebar says what Masna is doing (agents and jobs at work, of how many may run at
  once) and opens the Queue; the menu on your name holds the theme.

With `MASNA_DASHBOARD_PASSWORD` set, `/login` asks for it and **Sign out** sits in the menu on your name.
Old links from earlier PR comments and bookmarks redirect to the matching page.

Without a password the dashboard answers only on localhost. Actions are CSRF-protected JSON POSTs, and
pages run under a strict CSP.

## Command reference

Run with `masna <command>` after `npm i -g @masna-dev/cli` (or `npm link` in a clone, or
`npm run masna -- <command>`). Every command takes `--json`. `masna --help` lists the commands on one
screen, `masna <command> --help` shows one command's flags, and `masna help all` prints everything.

On a terminal the output uses colour, and `masna setup` asks with arrow-key choices. Piped output,
`--json`, `--yes` and coding agents get plain text; `NO_COLOR=1` turns colour off, `FORCE_COLOR=1`
turns it on.

| Command | What it does |
|---|---|
| `init [--deployment individual\|team]` | Set up the Masna home |
| `serve [--port 4600] [--host 127.0.0.1] [--poll 60]` | Dashboard, job worker, poller and webhook endpoint |
| `setup [--yes] [--repo owner/name] [--stack S]` | Walk through setup; `--yes` asks nothing and prints what is left |
| `doctor` | Check everything from scratch: Node, Docker, credentials, the GitHub App, projects, the pipeline and enforce. `--json` gives each check an `id`, a `status` and its `fix` (who does it, and the command) |
| `env set\|unset\|list` | Edit `.masna/.env` without showing values |
| `project add\|set\|list` | Manage projects, their pipeline, workflow and enforcement |
| `github-app create\|status` | Create Masna's GitHub App, or show where it is installed |
| `agent stacks` / `agent build-image` | List stacks / build the agent images |
| `task new\|list\|show\|approve\|revise\|tests\|tests-approve\|tests-revise\|retry\|cancel` | Work with tasks |
| `gate <project> <pr>...` / `scan` / `sync` | Judge PRs now / in bulk / record what happened to them |
| `check <repo-dir> <branch> [--base main]` | Judge a local branch before opening a PR |
| `report [<project>]` | Calibration and graduation per tier |
| `enforce <project> [--auto\|--human low\|medium]` | Switch tiers to auto-merge or back |
| `kill on\|off [<project>]` | Stop or resume all auto-merging |
| `cost [<project>] [--month YYYY-MM]` | Model spend |
| `reverts [<project>]` | Merges watched after landing |
| `ledger verify` | Check the event log's hash chain |
| `policy check <file>` / `policy suggest <project>` | Validate a policy file / print a starter for a project's repo |

Other environment variables: `MASNA_HOME`, `MASNA_DB` (SQLite path), `MASNA_KILL_SWITCH`,
`MASNA_DASHBOARD_PASSWORD`, `MASNA_WEBHOOK_SECRET`, `MASNA_PUBLIC_URL`, `MASNA_APP_ID` and
`MASNA_APP_PRIVATE_KEY` (override the App in `masna.yml`), `MASNA_ANTHROPIC_API_KEY` (the
optional AI classifier), `MASNA_LOCAL_CI_IMAGE` (the act runner image), `MASNA_NO_UPDATE_CHECK=1` (no daily check for a newer
Masna in `masna serve` and `masna doctor`).
