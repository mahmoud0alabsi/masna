# Using Masna

[Back to the README](../README.md)

## Day to day

- **Start it:** `npm run masna -- serve` (or `masna serve`). The dashboard is at
  http://127.0.0.1:4600. Without webhooks it polls GitHub every 60 seconds (`--poll` changes it).
- **New task:** **New task** in the sidebar (or the `N` key), or `masna task new web "Add a dark mode toggle" --body "..."`.
- **Approve or revise a plan:** the task's page, `masna task approve <id>`, or
  `masna task revise <id> "use the existing theme hook"`.
- **Check the tests** (when you asked to approve them): the task's page, `masna task tests <id>`, then
  `masna task tests-approve <id>` or `masna task tests-revise <id> "also cover an empty list"`. See
  [Test first](workflows.md#test-first).
- **Follow it:** the task's page shows its steps as a map of who acts (you, agents, Masna), and the
  Timeline tab every agent run with its cost and time. The pill in the header says what Masna is doing
  now and opens the list of what is running and waiting.
- **Review it:** a task that waits for you is in the **Inbox**. Its Review tab says why it needs you
  and how the gate decided, then **What to read**: the changed lines sorted into those to read, those
  covered by tests that failed before the change, and mechanical ones. **Changes** is the diff,
  **Proof** the evidence, and **Plan and request** the plan with the plans it replaced.
- **Send a pull request back:** while a task's PR waits for you, its page has **Ask agent to fix** on
  each finding and **Send back with a note** beside Approve and merge. Tick **Fix with others** on
  several findings to send them together. Each of these starts one fix round on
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
default to 4 quick jobs and 1 agent at once, each agent container with 2 CPUs and 4 GB; change them under
**Settings > Queue and limits** (for all projects) or in `masna.yml` (`workers: { jobs, agents, container_cpus, container_memory_gb }`).

## The dashboard

`masna serve` serves the dashboard at `/` (a Next.js app in `dashboard/`, exported to static files).
The sidebar has the project switcher at the top, **New task**, and then the pages. Pick **All projects**
in the switcher for the pages that cover every project.

- **Get started:** what is left before a task can run, with a button for each step. It is the first
  item in the sidebar until setup is done.
- **Inbox:** what waits for you (a plan to approve, a PR to review, a stuck task), what agents are
  working on, and what was done this week. For all projects it also lists the projects, with what
  each one needs.
- **Tasks:** every task in a list beside the open task: its steps, and the Review, Changes, Proof,
  Timeline and Plan and request tabs. An agent run can be watched while it works and replayed after.
- **Workflow:** the project's steps as a graph in three views (Short, Detailed, All steps) that you
  can drag and zoom, the preset and its settings, with an editor.
- **Rules:** the merge policy in plain words, and `MASNA.md`, read from the default branch. Change
  the policy in a form or in the file itself, and `MASNA.md` as text. Masna checks the policy as you
  edit, shows what changed, and saves it as a pull request that you merge on GitHub.
- **Insights:** pull requests judged and merged without you, what the agents cost by step and by
  model, how long your reviews take, and the hash-chained history. For one project, or for all.
- **Settings:** a project's settings, and under All projects Masna's own: this computer, sign-in and
  keys, GitHub, queue and limits, projects, and the switch that stops auto-merging.
- **Pull requests:** every PR the gate judged, with or without a task. Open it from ⌘K.
- **⌘K** (Ctrl+K): jump to any page, PR or task, or run an action.
- **Keys:** `N` opens a new task, `J` and `K` move through the list and open each item, `[` or
  Ctrl+B (⌘B) folds the sidebar. None of them fire while you type.
- The pill in the header says what Masna is doing (agents and jobs at work, of how many may run at
  once). The menu on your name, at the bottom of the sidebar, holds the theme: Dark, Light or System.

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
