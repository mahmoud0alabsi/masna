---
title: Commands
description: "Every masna command and environment variable."
---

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
| `open [--port 4600]` | Sign your browser in to the dashboard: prints a link and opens it |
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
