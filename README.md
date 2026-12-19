<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.png">
  <img src="docs/brand/banner-light.png" alt="Masna (مصنع): the factory for your code. Queue a task, review the result.">
</picture>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#how-a-task-runs"><b>How a task runs</b></a> ·
  <a href="#workflows"><b>Workflows</b></a> ·
  <a href="#command-reference"><b>Commands</b></a> ·
  <a href="#contributing"><b>Contributing</b></a>
</p>

**Masna** (مصنع, Arabic for "factory") is a software factory that runs on your own machine. It turns a
written request into a reviewed pull request. It plans the change, waits for you to
approve the plan, builds it with Claude Code or Codex in a Docker sandbox, runs your tests and your
CI, has agents review the result, fixes what they find, and opens a PR. After that it keeps going:
it fixes failing CI, answers review comments, resolves merge conflicts, and, once the record shows a
risk tier is safe, merges low-risk work on its own and watches main after every merge.

It is built for **one developer first**. It runs on your laptop, keeps its database in a single
file, serves its dashboard on `localhost`, and acts on GitHub as its own bot, never as you.

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/showcase-dark.png">
  <img src="docs/screenshots/showcase-light.png" alt="Masna's dashboard: the Workflow graph in front, with a task page and the Pull requests page behind it">
</picture>

<p align="center"><sub><b>Workflow</b> every step and who acts &nbsp;·&nbsp; <b>Tasks</b> each run, its time and cost &nbsp;·&nbsp; <b>Pull requests</b> risk and where each one stands</sub></p>

> **Agents propose, deterministic code decides.** The merge rules live in your repo, are read from
> the default branch only, and can only be loosened by a reviewed change. An AI can raise a PR's risk,
> never lower it.

## Contents

- [What it does](#what-it-does)
- [How a task runs](#how-a-task-runs)
- [Quick start](#quick-start)
- [Setup in detail](#setup-in-detail)
- [Using it](#using-it)
- [Workflows](#workflows)
- [The merge gate and the policy file](#the-merge-gate-and-the-policy-file)
- [Enforce: letting it merge](#enforce-letting-it-merge)
- [Proof of work](#proof-of-work)
- [Post-merge watch](#post-merge-watch)
- [The dashboard](#the-dashboard)
- [Command reference](#command-reference)
- [Safety properties](#safety-properties)
- [Running it for a team](#running-it-for-a-team)
- [Development](#development)
- [Contributing](#contributing)

## What it does

| | |
|---|---|
| **Tasks to PRs** | Write a task on the dashboard, the CLI or in Linear. Masna plans it, you approve the plan, agents build, test and review it, and it opens a PR with a proof of work. |
| **Merge gate** | Every PR (yours and its own) is judged against a policy in your repo: risk tier per path, size limits, tripwires, CI. The verdict is recorded in a tamper-evident ledger. |
| **Keeps PRs moving** | Failing CI gets fix rounds, review comments on its PRs get fixed, and merge conflicts with main get resolved, each with a cap before it hands the PR back to you. |
| **Earned auto-merge** | Starts in observe mode. When a tier has enough clean history, you switch it on and Masna merges that tier itself. High risk always needs you. |
| **Watches main** | After a merge it watches CI on the default branch and opens (or merges) a revert if the merge broke it. |
| **Shows its work** | A live dashboard of every task, step, agent run, PR, verdict and dollar spent. |

## How a task runs

```
request ─► plan ─► your approval ─► build ─► local CI ─► review ─► (challenge) ─► fix ⟲ ─► PR
                                                                                        │
         merge ◄── gate ◄── CI fix ⟲ · PR comment fixes ⟲ · conflict resolution ⟲ ◄─────┘
           │
           └─► watch main after the merge ─► revert if it broke
```

Each step, in order:

1. **Request.** A task comes from the dashboard (Tasks, New task), `masna task new`, or a Linear
   issue with the `masna` label. Dashboard tasks get a Linear issue too, and the issue's status
   follows the task.
2. **Plan.** An agent reads the repository and writes a plan with numbered steps and the files it will
   touch. Nothing is written yet.
3. **Approval.** You approve the plan on the dashboard, with `masna task approve <id>`, or in Linear
   (move the issue to Approved or comment `/approve`; `/revise <notes>` asks for a new plan). The
   Fast workflow lets plans that touch only low-risk files start on their own. Paths your policy
   gives approvers always wait for them.
4. **Build.** The builder agent (Claude Code by default, or Codex) makes the change in its own Docker
   container, which sees only that task's working copy and the one credential it needs. GitHub and
   Linear tokens never enter a container. Masna then runs your `install_command` and `test_command`
   itself; failing tests are a blocking finding.
5. **Local CI** (Careful). Your repository's own GitHub Actions jobs run on your machine with
   [act](https://github.com/nektos/act) before any agent reviews the change. A failing job goes
   straight back to be fixed. Workflow files come from the commit the task started from, so a change
   cannot make its own CI easier. Jobs that need secrets or macOS/Windows runners are left to GitHub.
6. **Review.** A reviewer agent grades each finding from P1 (nitpick) to P5 (critical) and points at
   the lines and evidence. Findings at or above the workflow's `block_at` send the change back.
   Before the reviewer runs, the change's own agent config (`.claude`, `.codex`, `.cursor`,
   `.mcp.json`, ...) is moved aside, so a change cannot set its reviewer's instructions.
7. **Challenge** (Careful, Review only). A second reviewer, from the other vendor by default,
   confirms, refutes (quoting the code) or downgrades each finding, and may add P4/P5 findings it can
   prove. The reviewer makes the final call; the PR shows each finding as agreed, downgraded,
   contested or added.
8. **Fix.** A fix agent works through the blocking findings, then the change is tested and reviewed
   again, up to the workflow's fix rounds. After that the task opens a draft PR and stops as
   **Stuck**; Retry grants as many rounds again.
9. **Pull request.** Masna pushes a `masna/*` branch and opens a PR as its bot, ending with a
   **Proof of work**: the test receipt, the plan's steps checked one by one against the diff, and
   optional before/after screenshots.
10. **CI fix.** If CI fails on its PR, Masna reads the failed step's log and a fix agent makes the
    smallest change that makes CI pass, pushed to the same branch. A fix that changes nothing, blames
    something outside the code (a flaky runner, a missing secret) or touches `.github/` or the policy
    file is not pushed. You can turn this on for PRs you open yourself too (`fix_own_pr_ci`).
11. **PR comment fixes** (Careful). Review comments people leave on Masna's PR send the task back to
    work once the newest comment is two minutes old. The fix is reviewed as usual, and the PR lists
    the comments it addressed.
12. **Conflict resolution.** When Masna's PR conflicts with the default branch, it merges main into
    the PR branch, a fix agent resolves the conflicted files keeping both sides' intent, and the
    result goes through tests, review and local CI again before it is pushed. It never pushes
    conflict markers, or a resolution that touches `.github/` or the policy file.
13. **Gate and merge.** The PR is judged like any other (see [the merge gate](#the-merge-gate-and-the-policy-file)).
    In enforce mode, a PR in a tier you switched on merges without you.
14. **Watch after merge.** Masna watches your CI on the merge commit (24 hours by default) and reverts
    a merge that broke main.

Every agent step can run on its own model: see [Models per step](#models-per-step).

## Quick start

You need **Node 24 or newer**, **Docker** (for the agents' sandboxes), **git**, and a Claude
subscription or API key.

```bash
git clone https://github.com/mahmoud0alabsi/masna.git && cd masna
npm install                     # also builds the dashboard
npm link                        # puts the `masna` command on your PATH

masna setup                     # walks you through the rest, asking only what it needs
masna serve                     # dashboard at http://127.0.0.1:4600
```

`masna setup` checks your machine, creates the factory home, takes your Claude token with
`claude setup-token` (typed with echo off, kept in `.masna/.env`), creates Masna's GitHub App in
your browser, adds your repo with the task pipeline on and builds the agents' image. It is safe to
run again: it skips what is done. Without `npm link`, use `npm run masna -- setup`.

Then:

1. Add a `.masna/policy.yml` to your repo, so tasks know how to install and test it:
   `masna policy suggest <project>` prints a starter guessed from the repo (see [Projects](#projects)).
2. Run `masna doctor` until it says **Ready**. The dashboard's Home page shows the same list under
   **Get started**, with the command for each step.
3. Go to **Tasks, New task**, describe the change, and approve the plan when it is ready.

**With a coding agent.** Masna ships a setup skill for Claude Code, Codex, Cursor and other agents
that read [Agent Skills](https://agentskills.io). It drives `masna setup` and `masna doctor --json`,
reads your repo to write its policy file, and hands you only the steps that need you (a sign-in, a
browser); it never sees your tokens. In Claude Code:

```bash
/plugin marketplace add mahmoud0alabsi/masna
/plugin install masna@masna
```

Other agents: `npx skills add mahmoud0alabsi/masna`. Then ask the agent to "set up Masna". Agents
working in this repository read [AGENTS.md](AGENTS.md).

## Setup in detail

### The Masna home and secrets

Everything Masna keeps lives in the **Masna home**, `./.masna` by default (`MASNA_HOME` moves
it). It is git-ignored.

| File | What it holds |
|---|---|
| `masna.yml` | Projects, workflows and settings. Plain YAML with **names** of env vars, never secrets. |
| `.env` | Your secrets, one `NAME=value` per line. Read at start; variables already exported in your shell win. Masna makes it private to you (`chmod 600`) if it is not. Write it with `masna env set NAME` (typed with echo off, never shown), list names with `masna env list`. |
| `ledger.db` | The SQLite database: decisions, tasks, agent runs, spend and the hash-chained event log. |
| `github-app/` | The GitHub App's private key, readable only by you. |
| `workspaces/<project>/` | Each project's working copies. Projects never share state. |

The secrets a solo setup uses in `.masna/.env`:

| Variable | Needed for | Where to get it |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude Code agents | `claude setup-token` (uses your subscription). Or point a project at an API key with `--agent-credential-env ANTHROPIC_API_KEY`. |
| `OPENAI_API_KEY` | Only if a project uses Codex as builder, reviewer or challenger | OpenAI dashboard |
| `LINEAR_API_KEY` | Only if you use Linear | Linear, Settings, Security & access, Personal API keys. Give it Read and Write (no Admin), for the project's team only. |
| `MASNA_USER` | Optional: who you approve plans as | Defaults to `git config user.email` |

The factory's own Settings page lists every credential it reads, by name only, with whether each is
set and still needed. Restart `masna serve` after editing `.env`.

### GitHub: Masna's own bot

Masna works on GitHub as **its own GitHub App**, so every comment, push, PR and merge shows as
`<app-name>[bot]`, never as you, and no personal token is needed. A new App is named
`masna-<your login>` (or `masna-<org>`) when that name is free on GitHub, and a random
`masna-xxxxxx` otherwise; `--app-name` or the name field on the Settings page picks your own.

- **Dashboard:** Settings, choose the bot's name, **Connect GitHub**, confirm on GitHub, then install
  the App on your account (and any organisation), choosing the repos.
- **Terminal:** `masna github-app create` (or `--org <org>`), then open the install link it prints.
- `masna github-app status` lists each project's repo and whether the App is installed there.

The App's key is saved under `.masna/github-app/`; only its id and the key's path go in
`masna.yml`. Commits are authored by the App's bot (Masna is the fallback author name). To give the
bot Masna's picture, download it from the Settings page and upload it under Display information on
the App's settings page on GitHub, with the badge background `#14171c`. Full details, permissions and the manual setup:
[docs/github-app.md](docs/github-app.md).

**Whose PRs.** A solo factory works only on your PRs and its own: PRs opened by you (`github_login` in
`masna.yml`, or the owner of the App you connected), by its bot, or by one of its tasks.
Collaborators' and bots' PRs (Dependabot, etc.) are left alone. Set a project's `prs: all` to change
that.

### Projects

Add a project from the dashboard (Settings, Add project) or the CLI:

```bash
masna project add web --repo you/web
masna project set web --pipeline on --stack node
masna agent build-image        # one image per stack in use
masna doctor                   # names exactly what is missing
```

A project's **Settings** page edits the same `masna.yml` entry: mode, pipeline, toolchain, builder
and reviewer agents, time limit, enforcement and Linear. Each section saves on its own and says when
a restart or an image rebuild is needed. Every change is recorded in the ledger.

In the repo itself, add `.masna/policy.yml`. `masna policy suggest <project>` prints a starter: the
[example policy](examples/policy.yml) with install and test commands guessed from the repo's root
files (lockfile, `package.json` scripts, `pyproject.toml`, `go.mod`, ...). Check them against your CI
before you commit it. It needs at least:

```yaml
pipeline:
  install_command: npm ci
  test_command: npm test
```

Every task starts from a fresh checkout, so without `install_command` tests fail with "not found", and
without `test_command` the reviewer has nothing to go on. `masna doctor` flags either one missing.

**Branch protection.** Masna only pushes `masna/*` branches, and `masna doctor` wants the default
branch protected. On a private repo on GitHub's free plan, which cannot be protected,
`masna project set <id> --allow-unprotected-branch on` lets it work anyway; doctor warns and every
such push is recorded.

### Stacks: the toolchain agents and tests run in

Masna builds each project's agent image itself: a base image with the language toolchain, plus its own
layer (git, build tools, the Claude Code and Codex CLIs, a writable `HOME`).

| `--stack` | Toolchain | Base image |
|---|---|---|
| `node` (default) | Node.js 24 LTS, npm, corepack (pnpm, yarn) | `node:24-bookworm-slim` |
| `python` | Python 3.13, pip, uv, poetry | `python:3.13-slim-bookworm` |
| `go` | Go 1.25 | `golang:1.25-bookworm` |
| `java` | JDK 21 (Temurin), Maven 3.9; Gradle via `./gradlew` | `maven:3.9-eclipse-temurin-21` |
| `rust` | Rust stable, cargo | `rust:1-slim-bookworm` |
| `dotnet` | .NET 10 SDK | `mcr.microsoft.com/dotnet/sdk:10.0` |
| `ruby` | Ruby 3.4, Bundler | `ruby:3.4-slim-bookworm` |
| `php` | PHP 8.4, Composer 2 | `php:8.4-cli-bookworm` |

Every stack also has Node and npm. For anything else, `--base-image <image>:<tag>` uses your own
pinned, Debian or Ubuntu based image (for example your CI's) with Masna's layer on top.
`masna agent stacks` lists stacks and which projects use them.

### Linear (optional)

```bash
masna project set web --linear-team ENG --linear-key-env LINEAR_API_KEY [--linear-project NAME]
```

Issues labelled `masna` (`--linear-label` changes it) become tasks, dashboard tasks become issues, the plan is posted as a
comment, and the issue's status follows the task. The team needs the statuses Todo, Plan review,
Approved, In Progress, In Review, Done and Canceled; `masna doctor` names any that are missing.

## Using it

- **Start it:** `npm run masna -- serve` (or `masna serve`). The dashboard is at
  http://127.0.0.1:4600. Without webhooks it polls GitHub every 60 seconds (`--poll` changes it).
- **New task:** Tasks, New task on the dashboard, or `masna task new web "Add a dark mode toggle" --body "..."`.
- **Approve or revise a plan:** the task's page, `masna task approve <id>`, or
  `masna task revise <id> "use the existing theme hook"`.
- **Follow it:** the task's page shows its graph (the steps its workflow runs), every agent run with
  its cost and time, findings, and the proof of work. The Queue page shows what is running and waiting.
- **When it is Stuck:** fix it yourself on the PR (green CI reopens the task) or press **Retry** for
  as many rounds again. `masna task cancel <id>` stops it.
- **Your own PRs:** with `review_own_prs` (the Review only workflow) Masna reviews the PRs you open and
  keeps one comment with its findings, without pushing to your branch. With `fix_own_pr_ci` it fixes
  failing CI on them.
- **Check a branch before you open a PR:** `masna check ../my-repo feature/x --base main` (nothing is recorded).
- **Stop everything:** the kill switch on the dashboard, `masna kill on`, or `MASNA_KILL_SWITCH=1`.

Limits that keep it in check: one task building per project at a time, a 20-minute timeout per agent
run (`--agent-timeout`), two tries per step, and the fix-round caps of the workflow. Worker slots
default to 4 quick jobs and 1 agent at once, each agent container with 2 CPUs and 4 GB; change them on
the factory's Settings page or in `masna.yml` (`workers: { jobs, agents, container_cpus, container_memory_gb }`).

## Workflows

Each project runs a **workflow**: a preset plus any settings you change on top. Pick it on the
project's Workflow page or with `masna project set <id> --workflow careful --fix-rounds 4`.

| Preset | Plan approval | Review | Fix rounds | Blocks at | Screenshots | Local CI | Fix PR comments | CI fix rounds |
|---|---|---|---|---|---|---|---|---|
| **Standard** (default) | always | one reviewer | 2 | P4 | yes | no | no | 2 |
| **Careful** | always | reviewer + challenger | 3 | P4 | yes | yes | yes | 3 |
| **Fast** | low-risk plans start on their own | one reviewer | 1 | P5 | no | no | no | 1 |
| **Review only** | no tasks are built: Masna reviews the PRs you open (reviewer + challenger) | | | | | | | |

The settings, as written in `masna.yml` under a project's `workflow:`:

| Setting | Values | What it does |
|---|---|---|
| `build_tasks` | on/off | Run the task path at all (off in Review only). |
| `plan_approval` | `always`, `skip-low-risk` | Whether low-risk plans wait for you. |
| `review` | `off`, `single`, `debate` | One reviewer, or a reviewer and a challenger. |
| `challenger` | `claude-code`, `codex`, empty | Empty means the other vendor from the reviewer. |
| `fix_rounds` | 0 to 5 | Fix rounds after a blocking review. |
| `block_at` | P3, P4, P5 | The lowest severity that blocks. Failing tests are always P5. |
| `screenshots` | on/off | Before/after screenshots in the proof (also needs `proof.screenshots` in the policy). |
| `local_ci` | on/off | Run the repo's GitHub Actions locally with act before review. |
| `fix_pr_comments` | on/off | Fix review comments people leave on Masna's PRs. |
| `ci_fix_rounds` | 0 to 5 | Rounds of fixing failing CI (and conflicts) on Masna's PRs. |
| `fix_own_pr_ci` | on/off | Also fix failing CI on PRs you open, pushing to your branch. |
| `review_own_prs` | on/off | Review the PRs you open, too. |
| `max_review_lines` | number or none | Bigger changes skip agent review and open as a draft for you. |

Each task keeps the workflow it started with, and a project's workflow cannot change while any task is
still on its way to a PR. Some things no workflow changes: every PR goes through the gate, only what
passes merges, high-risk paths and paths with approvers need a person, and merges are watched.

### Models per step

Every agent step can run on its own model. Unset steps use the agent's own default. Set them on the
Workflow page (Edit workflow, Models), in `masna.yml`, or with
`masna project set <id> --model plan=claude-opus-5-5 --model ci_fix=preset`:

```yaml
workflow:
  preset: careful
  models:
    default: claude-sonnet-5-5   # every Claude Code step left unset
    plan: claude-opus-5-5
    review: claude-opus-5-5
    ci_fix: claude-haiku-5-5
    challenge: gpt-5-codex       # the challenger runs on Codex here
```

The steps are `plan`, `build`, `review`, `challenge`, `fix`, `pr_comments`, `ci_fix` and `conflict`.
Names starting with `claude-` and Claude Code's aliases (`opus`, `sonnet`, `haiku`) go to Claude Code;
anything else goes to Codex. A model the step's agent cannot run is refused. Each run records the
model it used, and Spend shows cost by step and by model.

## The merge gate and the policy file

Every PR Masna works on is judged without an LLM first: facts from the GitHub API, the policy from the
**default branch** (never the PR), rules, size limits and tripwires. An optional AI classifier can
then only **raise** the risk. The verdict (`would_auto_merge`, `needs_human`, `blocked`, `pending`,
`not_ready`) is bound to the head SHA and the policy's hash and written to a hash-chained ledger.

```yaml
# .masna/policy.yml
version: 1
default_tier: high                 # files no rule covers are strict
rules:                             # strictest wins, per file and per PR
  - { name: docs, paths: ["docs/**", "**/*.md"], tier: low }
  - { name: app,  paths: ["src/**"], exclude: ["**/*.test.*"], tier: medium }
tripwires:                         # any hit means a person decides
  - { name: database, paths: ["**/migrations/**"], reason: schema changes }
size_limits:                       # can only escalate
  low: { max_lines: 200, max_files: 10 }
auto_merge: { low: auto, medium: human }   # high is always human
require_checks: true
llm: { enabled: false }
pipeline:
  install_command: npm ci
  test_command: npm test
```

Built-in tripwires always apply: changes to `.masna/**`, `CODEOWNERS`, `.github/workflows/**`,
`.github/actions/**`, `AGENTS.md`, `CLAUDE.md`, `.claude/**`, `.cursor/**`, `.codex/**`;
**test-weakening** (`it.skip`, `.only`, `@ts-ignore`, `eslint-disable`, removing more assertions than
you add); and **prompt injection** (text addressed to AI reviewers). Custom content tripwires match
added lines: `content_tripwires: [{ name, added: '<regex>', paths }]`. The policy can also name
approvers for paths (`people:` and `approvals:`) and set up screenshots (`proof.screenshots`). See
[examples/policy.yml](examples/policy.yml), and check a file with `masna policy check <file>`.

### Modes per project

- **`observe`** (the default): judge and record only. Nothing is written to GitHub by the gate.
- **`advisory`**: also posts the verdict on the PR, as one comment or a neutral check run. Never blocks.
- **`enforce`**: posts a required check, `masna/gate`, and merges what passes it.

The mode only governs what the gate does. The task pipeline (pushing branches, opening PRs) is
switched on separately with `--pipeline on`.

## Enforce: letting it merge

`masna report` shows each tier's record. A tier **graduates** after at least 30 settled PRs with no
reverts and at most 1.5% objections. Then:

```bash
masna project set web --mode enforce --ci-check test --ci-check lint
masna enforce web                # each tier: graduated?, auto or person
masna enforce web --auto low     # let the low tier merge on its own (--force before it graduates; recorded)
```

- The `masna/gate` check fails when CI fails, waits while it runs, and passes when the tier
  is on and the verdict is "would auto-merge", or when the right people approved.
- **Two styles:** `gate` (branch rules require the check and Masna merges) or `reviews` (GitHub's
  required reviews stay and Masna turns on auto-merge).
- **Drop-back:** the first revert of a PR Masna merged alone, or a change request after it, sends that
  tier back to needing a person and restarts its count.
- **Post-merge watch:** a check that passed before the merge and fails on the merge commit is re-run
  once to rule out flakiness; if it still fails and main has not been fixed, the tier drops back and
  Masna opens a revert PR (and merges it itself under `revert: auto` once its CI passes).
- It never merges a commit it did not judge: every merge names the head SHA that was checked.

## Proof of work

Every PR Masna opens ends with a **Proof of work** section, so you can decide without reading all the
code. The task's dashboard page shows the same section. Proof never changes the gate's verdict.

- **Test receipt:** the test command, pass and fail counts, how long it took, the new or changed tests
  and the end of the output, for the exact commit the tests ran on.
- **Plan checklist:** each of the plan's steps marked done, changed on purpose, partly done or not
  done, with links to the changed lines and tests. Masna checks every claim against the diff; a step
  not done blocks the PR like a blocking finding.
- **Screenshots (optional):** before and after shots of UI changes at phone and desktop width. Turn
  them on with a `proof.screenshots` block in the policy (see [examples/policy.yml](examples/policy.yml)).
  The images go to a `masna/proof` branch in the same repo that is never merged.

## Post-merge watch

A PR can pass every check and still break the default branch. For every PR Masna judged in a project
that enforces, it watches the CI you listed (`ci_checks`) on the merge commit for `revert_watch_hours`
(24 by default).

- A check counts against the PR only if it passed just before the merge and fails on the merge commit.
- A failed GitHub Actions job is re-run once; a pass on the re-run is logged as flaky.
- If the default branch has been fixed since, Masna does nothing.
- Otherwise the tier that merged the PR goes back to needing a person, and Masna opens a revert PR.
  Under `revert: auto` it merges the revert itself once its CI passes; `revert: ask` leaves it to you,
  and `revert: off` turns the watch off.

`masna reverts [<project>]` lists recent watches; the dashboard shows them on each PR page.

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

With `MASNA_DASHBOARD_PASSWORD` set, `/login` asks for it and **Sign out** sits in the header.
Old links from earlier PR comments and bookmarks redirect to the matching page.

Without a password the dashboard answers only on localhost. Actions are CSRF-protected JSON POSTs, and
pages run under a strict CSP.

## Command reference

Run with `masna <command>` after `npm link`, or `npm run masna -- <command>`. Every command takes
`--json`. `masna --help` prints the full list.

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
| `task new\|list\|show\|approve\|revise\|retry\|cancel` | Work with tasks |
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
optional AI classifier), `MASNA_LOCAL_CI_IMAGE` (the act runner image).

## Safety properties

These are covered by the test suite:

- `observe` writes nothing to GitHub from the gate; `advisory` only comments or posts a neutral check;
  only `enforce` merges, with its own identity and matching branch rules.
- The policy is read from the default branch, never from the PR being judged.
- LLM output can raise a tier, never lower it; if the API fails, the PR is treated as high risk. The
  diff is passed as marked untrusted data, and the model has no tools.
- Agents run in Docker with only their task's working copy and one credential. GitHub and Linear
  tokens stay outside the containers.
- A change cannot edit its own reviewer's config, its own CI, or the policy and get it pushed by a fix.
- Each decision is keyed by project, PR, head SHA and policy hash; a new push or policy re-judges.
- The event log is SHA-256 hash-chained; `masna ledger verify` detects edits.

## Running it for a team

Masna is built for one developer first. The same code can also run as one shared service:
`masna init --deployment team` switches to Postgres (`MASNA_DATABASE_URL`), requires a dashboard
password and a webhook secret, and works on every PR, not only yours. The task pipeline is not yet
available in a team deployment. See `masna --help` and [docs/github-app.md](docs/github-app.md) for
webhooks and branch rules.

## Development

```bash
npm install                 # engine + dashboard (npm workspaces)
npm test                    # engine tests (node --test, TypeScript run directly)
npm run typecheck
npm run dashboard:dev       # dashboard on :4610, proxying /api to the engine on :4600
npm run dashboard:build     # rebuild the static dashboard that `serve` uses
npm run dashboard:test
```

Layout: `src/` the engine (CLI, gate, ledger, task pipeline, agents, GitHub and Linear clients, API),
`dashboard/` the Next.js dashboard (its icons and the bot's picture are in `dashboard/public/brand/`),
`test/` the engine's tests, `examples/` sample `masna.yml`, `policy.yml` and App manifest, `docs/`
longer guides, `docs/brand/` the Masna logo and README banner, and `docs/screenshots/` the screenshots.

The engine runs TypeScript directly on Node 24 (type stripping), so there is no build step. GitHub is
the only git host supported.

## Contributing

Masna is a solo-developer tool first, and changes should keep that experience simple. Bug reports,
ideas and pull requests are welcome.

**Before you start**

- For anything bigger than a small fix, open an issue first and describe the problem and the change
  you have in mind, so we can agree on the approach before you write code.
- Keep each PR to one change. A feature, its tests and its README update belong together; an
  unrelated refactor does not.

**Making the change**

1. Branch from `main` with a short prefix: `feat/…`, `fix/…`, `docs/…` or `chore/…`.
2. Add or update tests with the change: engine tests in `test/`, dashboard tests in `dashboard/test/`.
   Tests run TypeScript directly with `node --test`.
3. Before you push, run:
   ```bash
   npm test
   npm run typecheck
   npm run dashboard:test
   npm run dashboard:build      # if you touched the dashboard
   ```
4. Update this README when behaviour, a command, a flag or a setting changes. The README is the
   user guide, so it should always match `main`.
5. Write commit messages as `type: what changed`, for example
   `feat: resolve merge conflicts on the factory's own PRs` or `fix(linear): ...`.

**Conventions**

- **Safety first.** Changes must keep the [safety properties](#safety-properties): the policy is read
  from the default branch, an AI can only raise risk, agents never see GitHub or Linear tokens, and
  nothing merges without a judged head SHA. A change that weakens one needs a test that shows why it
  is still safe.
- **No secrets, ever.** `masna.yml` holds names of env vars only; values live in `.masna/.env`,
  which is git-ignored. Never commit `.masna/`, keys, tokens or logs.
- **Plain words in the UI.** Dashboard text, CLI output and PR comments say what happened and what to
  do next in short, plain sentences, without internal jargon.
- **Solo developer first.** New features should work on one machine with SQLite and no extra
  services. Team-only behaviour must not make the solo setup harder.
- **Dependencies.** Add a new dependency only when it clearly earns its place, and say why in the PR.

**Pull requests**

Describe what changed and why, how you tested it, and include before and after screenshots for any
dashboard change.

**License of your contribution**

Your contribution is licensed under the AGPL v3, like the rest of Masna. By opening a pull request, you
also allow the project's owner, Mahmoud Alabsi, to release your contribution under other licenses later,
such as MIT.

## License

Copyright (C) 2026 Mahmoud Alabsi

Masna is licensed under the [GNU Affero General Public License v3.0](LICENSE). You can use, change and
share it for free. If you distribute a changed version, or let others use one over a network, you must
offer them its source code under the same license.
