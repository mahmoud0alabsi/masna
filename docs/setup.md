# Setting up Masna

[Back to the README](../README.md)

`masna setup` does most of this for you (see the [quick start](../README.md#quick-start)). This page
explains each part, and how to change it later.

## The Masna home and secrets

Everything Masna keeps lives in the **Masna home**, `~/.masna` by default. `MASNA_HOME` moves it,
and a folder that already has a `.masna/` (an older clone setup) keeps using that one when you run
`masna` from inside it. In a clone it is git-ignored.

| File | What it holds |
|---|---|
| `masna.yml` | Projects, workflows and settings. Plain YAML with **names** of env vars, never secrets. |
| `.env` | Your secrets, one `NAME=value` per line. Read at start; variables already exported in your shell win. Masna makes it private to you (`chmod 600`) if it is not. Write it with `masna env set NAME` (typed with echo off, never shown), list names with `masna env list`. |
| `ledger.db` | The SQLite database: decisions, tasks, agent runs, spend and the hash-chained event log. |
| `github-app/` | The GitHub App's private key, readable only by you. |
| `workspaces/<project>/` | Each project's working copies. Projects never share state. |

The secrets a solo setup uses in `.masna/.env`:

Each can also be saved on the dashboard, on the **Get started** page or under **Settings > Sign-in and keys**.
The keys for Codex and OpenCode can be saved in the workflow editor (**Edit workflow**) before any
project uses them.

| Variable | Needed for | Where to get it |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude Code agents | **Sign in to Claude** on the dashboard, `masna agent login`, or `claude setup-token` then `masna env set CLAUDE_CODE_OAUTH_TOKEN` (uses your subscription). Or point a project at an API key with `--agent-credential-env ANTHROPIC_API_KEY`. |
| `OPENAI_API_KEY` | Only if a project uses Codex as builder, reviewer or challenger | platform.openai.com/api-keys |
| `OPENCODE_API_KEY` | Only if a project uses OpenCode ([details](workflows.md#opencode)) | opencode.ai/auth |
| `MASNA_BOARD_TOKEN` | Only if your tasks are on a GitHub Projects board | GitHub, Settings, Developer settings, Personal access tokens, Tokens (classic). Tick only `project`. |
| `LINEAR_API_KEY` | Only if you use Linear | Linear, Settings, Security & access, Personal API keys. Give it Read and Write (no Admin), for the project's team only. |
| `MASNA_USER` | Optional: who you approve plans as | Defaults to `git config user.email` |

Masna's own Settings page lists every credential it reads, by name only, with whether each is
set and still needed. A key saved on the dashboard works at once; restart `masna serve` after editing
`.env` by hand or with `masna env set`.

## Setting up from the dashboard

The **Get started** page, first in the sidebar until setup is done, lists what is missing, with a button or a small form for each step, so
no terminal is needed. The first `masna serve` creates `masna.yml`.

- **Sign in to Claude** runs `claude setup-token` in the agents' image (built first when it is not there).
  Open the link, sign in, and paste the code back. Masna saves the token and never shows it. A sign-in
  left open stops after 10 minutes. **Paste a token instead** always works too.
- **Build the image** runs in the background, one build at a time. You can leave the page or reload it.
- **Turn on the pipeline** picks the project's toolchain and starts taking tasks without a restart.
- **How to test the repo** asks for the install and test commands, guessed from the repo's root files, and
  opens a pull request that adds `.masna/policy.yml` (or only the commands, when the file is there) from
  the branch `masna/policy-file`. Check it and merge it on GitHub: Masna never commits to the default
  branch and never merges this file itself. The step finishes once it is merged. Closed it? Open a new
  one from the same form. A file Masna cannot add to safely gets a link instead.
- **Keys** are masked, go only in `.env`, and only for the names Masna asks for. A variable exported
  where Masna was started has to be changed there.
- **Your email** is asked only when neither `MASNA_USER` nor git says who approves plans.

A team deployment has none of these buttons: it is set up in `masna.yml` and its environment.

## GitHub: Masna's own bot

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
[github-app.md](github-app.md).

**Whose PRs.** On your own machine Masna works only on your PRs and its own: PRs opened by you (`github_login` in
`masna.yml`, or the owner of the App you connected), by its bot, or by one of its tasks.
The repository owner's comments are acted on too. If you use a different account on one repository, set it for that project: Settings, General, "Your
GitHub username" (or `github_login` under the project). Comments from any other account are not acted
on, and the task says when it skipped one.
Collaborators' and bots' PRs (Dependabot, etc.) are left alone. Set a project's `prs: all` to change
that.

## Projects

Add a project from the dashboard (Settings, Add project) or the CLI:

```bash
masna project add web --repo you/web
masna project set web --pipeline on --stack node
masna agent build-image        # one image per stack in use (or the button on Get started)
masna doctor                   # names exactly what is missing
```

A project's **Settings** page edits the same `masna.yml` entry: mode, pipeline, toolchain, builder
and reviewer agents, time limit, enforcement and Linear. Each section saves on its own and says when
a restart or an image rebuild is needed. Every change is recorded in the ledger.

The repo itself needs a `.masna/policy.yml`. **Get started** opens a pull request that adds it. To
write it by hand, `masna policy suggest <project>` prints a starter: the
[example policy](../examples/policy.yml) with install and test commands guessed from the repo's root
files (lockfile, `package.json` scripts, `pyproject.toml`, `go.mod`, ...). Check them against your CI
before you commit it. It needs at least:

```yaml
pipeline:
  install_command: npm ci
  test_command: npm test
```

Every task starts from a fresh checkout, so without `install_command` tests fail with "not found", and
without `test_command` the reviewer has nothing to go on. `masna doctor` flags either one missing.

**Branch protection.** Setup finishes without it, but Masna only pushes and opens a pull request when
the default branch is protected: until then `masna doctor` warns, and a task stops at its pull request.
On a private repo on GitHub's free plan, which cannot be protected,
`masna project set <id> --allow-unprotected-branch on` lets it work anyway; doctor warns and every
such push is recorded.

## Stacks: the toolchain agents and tests run in

Masna builds each project's agent image itself: a base image with the language toolchain, plus its own
layer (git, build tools, the Claude Code, Codex and OpenCode CLIs, a writable `HOME`).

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

## Linear (optional)

```bash
masna project set web --linear-team ENG --linear-key-env LINEAR_API_KEY [--linear-project NAME]
```

Issues labelled `masna` (`--linear-label` changes it) become tasks, dashboard tasks become issues, the plan is posted as a
comment, and the issue's status follows the task. The team needs the statuses Todo, Plan review,
Approved, In Progress, In Review, Done and Canceled; `masna doctor` names any that are missing.

Masna works only on your issues, meaning those of whoever owns the API key, so other people can run
their own Masna on the same team:

- A labelled issue becomes a task when it is assigned to you. One you opened that nobody is assigned
  to counts too, and Masna assigns it to you. Others are left alone; the Tasks page lists them.
- A dashboard task's issue is assigned to you.
- `/approve`, `/revise` and a move to Approved count from you, or from an approver your policy names
  for the files the plan touches.
- Giving an issue to someone else stops its task. Assigning it back does not restart it.
- A plan for an issue someone else opened always waits for approval, whatever the Plan settings say, and
  once the build starts, later edits to that issue do not change what is built.

Tasks already running when you update carry on. To take every labelled issue whoever it belongs to,
use `--linear-issues all`, or "Whose issues" in the project's settings.

## GitHub Projects board (optional)

Instead of Linear, a project can take its tasks from a GitHub Projects board:

```bash
masna env set MASNA_BOARD_TOKEN
masna project set web --board https://github.com/users/you/projects/1
```

The token is a **classic** personal access token with only the `project` scope. A board on a personal
account is out of reach of GitHub Apps and of fine-grained tokens, so this one job uses your own
token: card moves show under your name, while branches, pull requests and checks stay with the App.

Add these columns to the board's Status field: **Ready for Masna**, **Plan review**, **Approved**,
**In Progress**, **In Review**, **Done** and, to stop tasks from the board, **Canceled**.
`masna doctor` names any that are missing.

- Move a card to **Ready for Masna** and it becomes a task. Tasks you write on the dashboard become
  draft cards.
- Read the plan in Masna, then approve it there or move the card to **Approved**. GitHub does not say
  reliably who moved a card, so a move counts as yours: anyone who can edit the board can approve.
- The card follows the task. Move it to **Canceled** or archive it to stop the task.
- A draft card shows the task's status and pull request at the end of its text.
- Issue cards work too, for issues of the project's own repository. In a private repository a token
  with only `project` cannot read them: use draft cards there. A plan for an issue somebody else wrote
  always waits for you.
- A board holds the tasks of one project. There is no `/approve` comment on boards yet.

## Running it for a team

Masna is built for one developer first. The same code can also run as one shared service:
`masna init --deployment team` switches to Postgres (`MASNA_DATABASE_URL`), requires a dashboard
password and a webhook secret, and works on every PR, not only yours. The task pipeline is not yet
available in a team deployment. See `masna --help` and [github-app.md](github-app.md) for
webhooks and branch rules.
