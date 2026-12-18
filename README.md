# Software Factory: merge gate, decision ledger, service and dashboard

A team tool for safely removing the human-review bottleneck on AI (and human) pull requests.
Phase 0 runs in **observe mode**: it judges every PR against a written policy and records what it
*would* do, while people keep merging as usual. When the record proves a tier is safe, the team
decides to enforce it.

> Agents propose, deterministic code decides. The policy lives in each repo, is read from the
> default branch only, and can only be loosened by a human-reviewed change.

## What it does

```
PR ──► facts (GitHub API, no LLM) ──► policy from default branch ──► rules + size limits + tripwires
                                                                             │
                              optional LLM classifier (can only RAISE risk) ◄┘
                                                                             │
                     verdict, bound to head SHA + policy hash ──► ledger (hash-chained events)
                                                                             │
                     sync: what humans actually did (merged? changes requested? reverted?)
                                                                             │
                     report: per-tier calibration + graduation check (≥30 settled, 0 reverts, ≤1.5% objections)
```

Verdicts: `would_auto_merge` · `needs_human` · `blocked` (CI failing) · `pending` (CI running) · `not_ready` (draft/closed).

## Its own GitHub identity

Press **Connect GitHub** on the factory's **Settings** page (or run `factory github-app create`) once: the factory creates its own GitHub App in your browser, keeps
the key on your machine, and from then on reads, comments, pushes, opens PRs and merges as that App's
bot for every project, on your personal account and on any organisation you install it on.
Details: [docs/github-app.md](docs/github-app.md).

## Multiple projects, isolated

One factory serves many repos. Each project has its own repo, token, policy, mode, ledger rows and
workspace folder (`workspaces/<id>/`). Projects never share state.

```bash
factory project add web --repo acme/web --token-env WEB_GITHUB_TOKEN
factory project add api --repo acme/api --token-env API_GITHUB_TOKEN
factory project list
```

`factory.yml` is plain YAML with no secrets or machine paths in it — commit it to a team "factory" repo.

## Setup for a team

1. **Install** (Node ≥ 24; runs TypeScript directly, no build step):
   ```bash
   npm install && npm link        # provides the `factory` command
   ```
   `npm install` also builds the dashboard (a Next.js app in `dashboard/`, exported to static files
   that the engine serves). If you install with `--ignore-scripts`, or change the dashboard's source,
   run `npm run dashboard:build`; `factory doctor` warns when the build is missing or stale.
2. **Credentials — never personal logins.**
   - GitHub: create a team **GitHub App** (or fine-grained token owned by a service account) with
     **read-only** permissions: Contents, Pull requests, Checks, Commit statuses, Metadata. Put its
     token in the env var named by each project's `token_env` (CI secret, vault, etc.).
     GitHub Enterprise Server: `--api-url https://ghe.example.com/api/v3`.
   - LLM classifier (optional): a team/service key in `FACTORY_ANTHROPIC_API_KEY`
     (or `ANTHROPIC_API_KEY`; `ANTHROPIC_BASE_URL` for a gateway).
3. **Policy per repo:** copy [`examples/policy.yml`](examples/policy.yml) to `.factory/policy.yml` in each repo,
   adapt paths to that codebase, and merge it via normal review. Validate with
   `factory policy check .factory/policy.yml`. To try a policy before committing it, register the
   project with `--local-policy ./draft-policy.yml`.
4. **Run it** on a schedule (cron, CI job, or a small shared server):
   ```bash
   factory scan web --state open        # judge open PRs (re-judges only new SHAs / policy versions)
   factory sync web                     # record outcomes for judged PRs
   factory report                       # calibration across all projects
   factory ledger verify                # tamper check
   ```
   Check local branches before opening a PR (developers and agents):
   `factory check ../my-repo feature/x --base main` — uses the base branch's policy, assumes CI green, records nothing.

   Backtest a policy on history first: `factory scan web --state merged --limit 200 && factory sync web && factory report web`.

`FACTORY_HOME` (default `./.factory`) holds `factory.yml`, `ledger.db` and `workspaces/`, and on your
own machine a private `.env` with the keys the factory needs (`CLAUDE_CODE_OAUTH_TOKEN=…`,
`LINEAR_API_KEY=…`, one per line). The factory reads it at start; variables exported in the shell win.
`FACTORY_DB` can point the ledger elsewhere. All commands accept `--json`.

## Two ways to run it: individual and team

The same code runs both ways. Pick one per factory home with `factory init --deployment individual|team`
(or `FACTORY_DEPLOYMENT`).

| | Individual (each developer's machine) | Team (one shared service) |
|---|---|---|
| Database | SQLite file in `$FACTORY_HOME` (zero setup) | Postgres via `FACTORY_DATABASE_URL` (required) |
| Triggers | Polling (default every 60s); webhooks optional | GitHub webhooks + polling fallback (default 300s) |
| Dashboard | `http://127.0.0.1:4600`, no login, localhost only | Login with `FACTORY_DASHBOARD_PASSWORD` (required) |
| Webhook secret | optional | `FACTORY_WEBHOOK_SECRET` (required) |
| Typical mode | `observe` (private; nothing posted) | `advisory` (verdict posted on PRs for everyone) |
| Replicas | one | several can share the database: the job queue and hash chain use Postgres advisory locks |

`factory serve` refuses to start a team deployment that is missing any requirement, and refuses an
individual one that listens beyond localhost without a password.

```bash
# Individual
factory init --deployment individual
factory project add web --repo acme/web --token-env WEB_GITHUB_TOKEN
WEB_GITHUB_TOKEN=... factory serve            # http://127.0.0.1:4600

# Team (e.g. a small VM or container behind HTTPS)
factory init --deployment team
factory project add web --repo acme/web --token-env WEB_GITHUB_TOKEN \
  --mode advisory --write-token-env WEB_FACTORY_WRITE_TOKEN --advisory-channel comment
FACTORY_DATABASE_URL=postgres://... FACTORY_DASHBOARD_PASSWORD=... FACTORY_WEBHOOK_SECRET=... \
FACTORY_PUBLIC_URL=https://factory.acme.dev WEB_GITHUB_TOKEN=... WEB_FACTORY_WRITE_TOKEN=... factory serve
```

GitHub webhook (repo or org settings, or your GitHub App): payload URL `https://<host>/webhook/github`,
content type `application/json`, the same secret, events: *Pull requests, Pull request reviews,
Check suites, Statuses, Pushes*.

### Modes per project

- `observe`: judge and record only. Writes nothing to GitHub.
- `advisory`: also posts the verdict on the PR, either as one comment edited in place
  (`comment`) or as a **neutral** check run (`check_run`, needs a GitHub App token). It never blocks
  or merges. It uses a **separate** write token (`write_token_env`) so reads and writes stay apart.
  It posts only when the commit or the verdict changes.
- `enforce`: posts a required check, `software-factory/gate`, and merges what passes it, for the
  risk tiers a person has switched on after they graduate. See [Phase 3](#phase-3-enforce).

### How the service works

```
GitHub webhook ─┐                        ┌─> gate (rules → content tripwires → optional AI) ─> ledger
poller ─────────┼─> durable job queue ───┤
dashboard ──────┘   (dedup, retry with   └─> outcome sync (merged / reviews / reverts) ─────> ledger
"Re-check"           backoff, survives                         │
                     restarts)                                  └─> advisory comment / check run
```

- **The webhook only queues.** It never runs the gate inline, so slow GitHub or AI calls can't time out deliveries.
- **The poller is cheap.** It queues a PR only when it is new, has a new commit, the policy changed, or CI was pending.
- **CI pending is rechecked.** When CI is pending the PR is rechecked after 2 minutes, though a check-suite webhook usually arrives first.
- **A policy change re-judges.** A push that changes the policy file on the default branch re-judges every open PR.
- **Two kinds of worker slot.** Quick jobs (judge, merge, outcome checks, Linear sync) and agent jobs
  (a task's build or review container) run in separate slots, so a long build never holds up a merge.
  Defaults: 4 jobs and 1 agent at once, each agent container with 2 CPUs and 4 GB. Change them on the
  factory Settings page (it suggests counts for your machine and Docker's limits) or in `factory.yml`:
  `workers: { jobs: 4, agents: 1, container_cpus: 2, container_memory_gb: 4 }`.
- **One job per PR or task at a time.** A job waits while another job for the same PR or task runs.
- **Whose PRs.** An individual factory works only on your pull requests and its own: PRs opened by
  you (`github_login` in `factory.yml`, or the owner of the GitHub App you connected), by the
  factory's bot, or by a factory task. Anyone else's (collaborators, Dependabot) is left to people:
  nothing is judged, posted or merged, and in enforce mode its required check says a person decides.
  Set a project's `prs: all` (or Settings, "Pull requests") to work on every PR; a team factory does.
- **The Pipeline tab** of each project draws its pipeline as a map: the task path (request, plan,
  approve, build, review, pull request) and the path every PR takes (gate, merge, watch after merge).
  Each stage shows who acts (you, an agent, or the factory), the project's settings for it with an
  Edit link to the field (or a note that it lives in `.factory/policy.yml`), what sits there now
  (stuck tasks where they will resume), and the last 30 days: how many, success rate, typical time,
  cost. Stages a project does not use show as off, with why.
- **The Queue page** (`/queue`) shows each slot, the agents running, what waits and why, what gave up
  (grouped by cause, with Retry), and the last 24 hours. The header shows running and waiting counts.

### Dashboard

`factory serve` serves the dashboard at `/`. It lives in `dashboard/` (Next.js, exported to static files): `npm install` builds the dashboard; rebuild by hand with `npm run dashboard:build`, or work on it live with `npm run dashboard:dev` (port 4610, proxying `/api` to the engine at `FACTORY_URL`, default `http://localhost:4600`). It reads the JSON API (`/api/session`, `/api/projects/<id>/orchestration`, …) and gets live updates from `/api/events` (Server-Sent Events, including changes made from the CLI or other replicas).

- **Home:** every project as a card: what broke main, what needs a person, what is running, and which tiers auto-merge.
- **Orchestration (per project):** a live canvas from task to plan, build, review, PR, gate and after-merge watch. Each card says its state in words as well as colour: teal is running, amber needs a person, coral broke or failed, green is done. Click a card for its details in a side rail; the stage list replaces the canvas on a phone.
- **Pull requests, Tasks, Settings, Spend (per project):** the PR table and verdict pages, the task board with each task's plan, proof and agent runs, the enforcement settings with the tier switches and kill switch, and the month's model spend.
- **Ledger:** whether the hash chain is intact, every event, the job queue and its errors.
- **⌘K (Ctrl+K on Windows and Linux):** jump to any page, PR or task, or act: check now, re-check a PR, retry or cancel a task, the kill switch, a tier switch, the theme. Risky commands ask first, and the palette only offers what your session may do.
- **Themes:** Dark, Light or System, from the header or ⌘K, remembered per browser.
- **Sign-in:** with `FACTORY_DASHBOARD_PASSWORD` set, `/login` asks for it and **Sign out** sits in the header.
- **Old links redirect.** Links the factory posted before (in PR comments and check runs: `/projects/<id>/prs/<n>`), old bookmarks (`/projects/<id>`, `/tasks/<n>`, `/activity`) and `/app/…` move permanently (301) to the matching new page, after sign-in when a password is set.
- **JSON API:** `/api/projects`, `/api/projects/<id>/decisions`, `/api/projects/<id>/report`, `/healthz`.

### Settings from the dashboard

On an individual factory, a project's **Settings** page edits its `factory.yml` entry: the mode, the
task pipeline, the agents' toolchain (stack or your own base image), the builder and reviewer, the
time limit, enforcement (style, merge method, required CI, what happens when main breaks) and Linear.
Each section saves on its own, takes effect without a restart where it can, and says when one is
needed (turning the pipeline or enforce mode on for the first time) or when to rebuild the agent
image. Every change is checked like `factory project set` and recorded in the ledger. Token fields
take env var names only. The repo policy is not here: it changes through a reviewed PR to
`.factory/policy.yml`. A team factory keeps settings in `factory.yml` and the CLI.

The factory's own **Settings** page (in the header) shows who the factory is on GitHub, with
**Connect GitHub**, the bot's rename link, where the App is installed and **Disconnect**; the
credentials it reads, by name only, with whether each is set and still needed; who plans are
approved as; the kill switch for every project; and its projects, with **Add project** (observe mode).

A project's Settings page also shows the project's **GitHub identity**: the factory's App and whether it is installed
on the repo, or the tokens in use. See [docs/github-app.md](docs/github-app.md).

### Dashboard security

- **No password means localhost only.** Without a password the dashboard answers only to localhost Host headers, which blocks DNS rebinding.
- **Sessions are signed cookies** (HttpOnly, SameSite=Strict, and Secure behind https `FACTORY_PUBLIC_URL`).
- **Every action is a JSON POST to `/api`** with the session's CSRF token in an `X-CSRF-Token` header, a same-origin request and a JSON body (128 KB max). Any other method outside `/api` and the webhook is refused (405), so a form in a stale tab changes nothing.
- **Pages are locked down.** The app's pages get a CSP that allows only the hashes of their own inline scripts, and React escapes every value it renders.
- **PR comments are sanitized.** Comment text has HTML stripped and @mentions defused, so PR content can't ping people or inject markup.

## Policy in one screen

```yaml
version: 1
default_tier: high                 # uncovered files are strict
rules:                             # strictest wins per file and per PR
  - { name: docs,  paths: ["docs/**", "**/*.md"], tier: low }
  - { name: app,   paths: ["src/**"], exclude: ["**/*.test.*"], tier: medium }
tripwires:                         # any hit → needs a human
  - { name: database, paths: ["**/migrations/**"], reason: schema changes }
size_limits:                       # only escalate
  low: { max_lines: 200, max_files: 10 }
auto_merge: { low: auto, medium: human }   # high is always human
require_checks: true
always_human_authors: []
llm: { enabled: false }
```

Content tripwires read the diff's added lines (custom ones via `content_tripwires: [{ name, added: '<regex>', paths }]`).
Built-in content tripwires always apply: **test-weakening** (`it.skip`, `.only`, `xit`, `@ts-ignore`,
`eslint-disable`, or removing more assertions than you add in test files) and **prompt-injection**
(text addressed to AI reviewers, "ignore previous instructions", …).

Built-in path tripwires always apply: `.factory/**`, `CODEOWNERS`, `.github/workflows/**`,
`.github/actions/**`, `AGENTS.md`, `CLAUDE.md`, `.claude/**`, `.cursor/**`, `.codex/**`.
Renamed files are checked against both old and new paths.

## Phase 2: the factory pipeline

A task is a written request the factory carries to an open pull request. A person approves a plan
before any code is written; the existing gate then judges the PR like any other.

```
new → planning → plan_review ⇢ a person approves → building → reviewing ⇄ fixing (≤ 2 rounds) → pr_open → done
```

- **Where tasks come from:** the dashboard (Tasks → New task), the CLI (`factory task new`), or a
  Linear issue with the `factory` label. Both sides stay in sync: a dashboard task gets a Linear issue,
  the plan is posted as a comment, and the issue's status follows the task.
- **Who approves:** the policy file names people and the paths they guard. No matching rule means
  anyone may approve. Approve on the dashboard, with `factory task approve <id>`, or in Linear (move
  the issue to Approved, or comment `/approve`; `/revise <notes>` asks for a new plan). A move to
  Approved counts only when Linear says who made it; some workspaces do not, and then the factory
  moves the issue back and asks for `/approve`, which always carries its author.
- **Agents:** Claude Code (default) or Codex, each run in its own Docker container that sees only that
  task's working copy and the one credential the project names. The GitHub and Linear tokens never
  enter a container. The factory runs the repo's `install_command` and `test_command` itself, in the
  same container; failing tests count as a blocking finding.
- **Stacks:** the container carries the repo's language toolchain. Pick one per project with
  `--stack` (`node` by default), or name your own base image with `--base-image`. See
  [Stacks](#stacks-the-toolchain-agents-and-tests-run-with).
- **Limits:** one task building per project, a 20-minute timeout per run, two tries per step, two fix
  rounds. After that the task opens a draft PR and stops as **Stuck**; Retry grants two more rounds.
- **Branches:** the factory only pushes `factory/*` branches and never merges. `factory doctor`
  refuses to call a project ready until its default branch is protected.
- **Testing on a repo that cannot be protected** (a private repo on a free GitHub plan):
  `factory project set <id> --allow-unprotected-branch on` lets the pipeline push anyway. Doctor
  shows a warning while it is on, and every such push is recorded on the ledger
  (`task.unprotected_push`). Switch it back with `--allow-unprotected-branch off`.
- **Individual deployments only for now.** A team deployment refuses `pipeline: on` until the team
  dashboard can tell who is signed in.

### Turn it on for a project

```bash
factory project set web --pipeline on --push-token-env WEB_PUSH_TOKEN \
  --stack python \
  --linear-team ENG --linear-key-env LINEAR_API_KEY      # Linear is optional
factory agent build-image                                # one image per stack in use
factory doctor                                           # says exactly what is missing
```

Environment (names only in `factory.yml`, values in your shell or secret store):

| Variable | What it is |
|---|---|
| push token (`--push-token-env`) | Fine-grained token for that repo: Contents write + Pull requests write |
| `CLAUDE_CODE_OAUTH_TOKEN` | From `claude setup-token` (subscription), or set `--agent-credential-env ANTHROPIC_API_KEY` |
| `OPENAI_API_KEY` | Only when a project uses `--agent codex` or `--reviewer codex` |
| Linear key (`--linear-key-env`) | Linear → Settings → Security & access → Personal API keys. Give it **Read** and **Write** only (no Admin; Write already covers creating issues and comments) and team access to the project's team only. |
| `FACTORY_USER` | Your email, for approvals from the dashboard and CLI (default: `git config user.email`) |

`--linear-project NAME` (optional) limits the factory to one Linear project in that team: it reads
labelled issues only from that project and files dashboard tasks into it. The team needs the statuses
Todo, Plan review, Approved, In Progress, In Review, Done and Canceled; `factory doctor` names any
that are missing.

In the repo's policy file:

```yaml
people:
  sara: { linear: sara@example.com }
approvals:
  - paths: ["src/billing/**"]
    approvers: [sara]
pipeline:
  install_command: npm ci
  test_command: npm test
```

Set both. Every task starts from a fresh checkout, so without `install_command` tests that need
dependencies fail with "not found"; without `test_command` the factory runs no tests and the reviewer
has nothing to go on. `factory doctor` flags either one missing.

### Workflows: how much each project's work goes through

Each project runs a workflow: a preset plus the settings you change on top of it. Pick it on the
Workflow page or with `factory project set <id> --workflow careful --fix-rounds 4`.

| Preset | Plan approval | Review | Fix rounds | Screenshots | Local CI | Fix PR comments | CI fix rounds |
|---|---|---|---|---|---|---|---|
| Standard (default) | always | one reviewer | 2 | yes | no | no | 2 |
| Careful | always | reviewer and challenger | 3 | yes | yes | yes | 3 |
| Fast | low-risk plans start on their own | one reviewer | 1 | no | no | no | 1 |
| Review only | no tasks are built: the factory reviews the PRs you open | | | | |

Some things no workflow changes: every PR goes through the gate, only what passes merges, paths
the policy marks high risk or gives approvers still need a person, and merges are watched. A plan
starts without approval only when every file it names is low risk in the policy and no approver
rule covers it.

Each task keeps the workflow it started with. While any task is still on its way to a PR, the
workflow cannot change: let those tasks reach a PR, or cancel them, first. The reviewer grades each finding from P1 (a nitpick) to P5 (critical) and points at the lines and
evidence; the workflow's `block_at` (P5, P4 or P3) decides which ones send the change back to be
fixed. Failing tests are always P5. Before the reviewer runs, the change's agent config
(`.claude`, `.codex`, `.cursor`, `.mcp.json`, ...) is moved out of its working copy, so a change
cannot set its own reviewer's hooks or instructions. With `max_review_lines` set, a bigger change
skips the agent review and opens as a draft PR for a person. With review set to `debate` (Careful),
a challenger, the other vendor by default, confirms, refutes (quoting the code) or downgrades each
finding and may add only P4 or P5 ones it can prove; the reviewer makes the final call on what was
refuted, and the PR shows each finding as agreed, downgraded, contested or added. If the other
vendor's credential is not set, a second session of the reviewer's agent challenges instead. With
`fix_pr_comments` on (Careful), review comments people leave on the factory's open PR send the task
back to work: inline comments and the text of submitted reviews count, from people who can write to
the repository (bots and conversation comments do not). The factory waits until the newest comment is
two minutes old, fixes, reviews the fix as usual, updates the PR and lists the comments it worked on.
A stuck task's draft PR is not picked up; press Retry.

With `ci_fix_rounds` above 0, failing CI on the factory's open PR sends the task back to work. When
the gate sees a check fail on the PR's head, the factory reads why (the failed step and its log,
which needs the `actions:read` permission), and a fix agent makes the smallest change that makes CI
pass, nothing else. The fix is pushed to the PR's own `factory/*` branch without another review
round, since CI running again is the check, and one comment on the PR says what was done. A fix that
changes nothing, says the failure is not in the code (a flaky runner, a missing secret), or touches
`.github/` or the policy file is not pushed. After the workflow's rounds, or such a fix, the task
stops as Stuck and the PR is yours: fix it by hand (green CI opens the task again), or press Retry
for as many rounds again. Green CI starts the count over.

With `fix_own_pr_ci` on (off in every preset), pull requests you open yourself get the same CI fixes,
and the fix is pushed onto your branch. Only yours (`github_login`, or the owner of a person-owned
App), only on a branch of the repository (never a fork), never the default branch, and only if the
branch is still at the commit CI failed on. Anyone else's PR is never pushed to, even with `prs: all`.

With `local_ci` on (Careful), the repository's own GitHub Actions jobs run on this machine with
[act](https://github.com/nektos/act) before the PR opens: the jobs in the project's `ci_checks`, or
every `pull_request` job when none are listed. A failing job is a P5 finding, with its log, and goes
through the fix rounds like failing tests; the PR says which jobs passed locally. The workflow files
come from the commit the task started from, so a change cannot make its own CI easier. No secrets
or GitHub token are passed, and jobs that need secrets or run on macOS or Windows are skipped and
left to GitHub. Nothing is installed on this machine: act runs in a container the factory builds on
first use (`software-factory/act:0.2.99`, from act's official release, checked against its published
checksum). That container gets the Docker socket so it can start the job containers; the job
containers, where the repository's code runs, never do. Without Docker the PR still opens and says
local CI did not run. The runner image is `catthehacker/ubuntu:act-latest` (about 2.3 GB, pulled
once); `FACTORY_LOCAL_CI_IMAGE` picks another.

With `review_own_prs` on (Review only), pull requests you write get the same agent review: when the
gate judges a new head, the factory checks the PR out in the sandbox, runs the install and test
commands, the reviewer (and the challenger under `debate`), and keeps one comment on the PR with the
summary and findings, updated on each new commit. It never pushes to your branch, and comments on
these PRs are not sent to a fix agent. Drafts are skipped. Posting the comment needs the push
credential. The review shows on the Tasks page as "Review PR #N".

### Stacks: the toolchain agents and tests run with

Each project's agents, install command and test command run in one image, and the factory builds that
image itself. A base image supplies the language toolchain; the factory always adds the same layer on
top: git, build tools, the Claude Code and Codex CLIs (with their own Node, in `/opt/sf`, so any base can
run them), and a writable `HOME`. Nobody hands the factory a finished image, so it knows what runs.

| `--stack` | Toolchain | Base image |
|---|---|---|
| `node` (default) | Node.js 24 LTS, npm, corepack (pnpm, yarn) | `node:24-bookworm-slim` |
| `python` | Python 3.13, pip, uv, poetry | `python:3.13-slim-bookworm` |
| `go` | Go 1.25 | `golang:1.25-bookworm` |
| `java` | JDK 21 (Temurin), Maven 3.9; Gradle through `./gradlew` | `maven:3.9-eclipse-temurin-21` |
| `rust` | Rust stable, cargo | `rust:1-slim-bookworm` |
| `dotnet` | .NET 10 SDK | `mcr.microsoft.com/dotnet/sdk:10.0` |
| `ruby` | Ruby 3.4, Bundler | `ruby:3.4-slim-bookworm` |
| `php` | PHP 8.4, Composer 2 | `php:8.4-cli-bookworm` |

Every stack also has Node and npm, so a Python or Go repo with a JavaScript front end still installs.

**Your own toolchain:** `factory project set api --base-image ghcr.io/acme/ci-base:3.2`. The factory
writes the Dockerfile with your image on the `FROM` line and its own layer after it. The base must be
pinned (a version tag or `@sha256:` digest, never `:latest` or no tag) and Debian or Ubuntu based; the
build stops with a clear message if `apt-get` is missing. Use this for a language or version the list
lacks, or for your CI's base image so tasks build exactly as CI does.

- `factory agent stacks` lists the stacks and which project uses each.
- `factory agent build-image` builds one image per stack or base in use, tagged
  `software-factory-agent:<stack>-<hash>`. The hash covers the whole Dockerfile, so a new base or a
  factory upgrade gives a new tag, and `factory doctor` says to build it.
- The container runs as your user with `HOME=/tmp/home`. Package caches live there (Maven, Cargo,
  npm, Composer), and the Python and Ruby stacks let that user install packages.
- Configs from before stacks that set `agent.image` by hand still run, but doctor flags them: the
  factory cannot build or vouch for that image. `--stack` or `--base-image` replaces it.

## Phase 3: enforce

Enforce mode lets the factory merge low-risk work without a person, one tier at a time, once the
evidence says it is safe.

- **The check:** on every PR the factory posts `software-factory/gate`. It fails when CI fails, waits
  while CI runs, and passes when either the tier is switched on and the verdict is "would auto-merge",
  or the right people approved (the policy's `approvals` rules, `CODEOWNERS`, else anyone with write
  access). Approvals from the author, bots, or on an older commit do not count. Paths with owners
  (policy `approvals` rules or `CODEOWNERS`) always need those owners, even in an auto tier. A project
  must list the CI that must pass (`--ci-check`); a listed check that has not reported yet is pending.
- **Two styles per project:** `gate` (default: branch rules require the check, and the factory merges,
  through the merge queue when there is one) or `reviews` (GitHub's required reviews stay, and the
  factory turns on GitHub auto-merge for PRs that pass without a person).
- **Tiers switch on one at a time** after they graduate: `factory enforce web --auto low`, or the
  dashboard. High risk always needs a person. `--force` switches on early and is recorded.
- **Drop-back:** the first revert of a PR the factory merged alone, or a change request after it,
  sends that tier back to needing a person, comments on the PR, and restarts its graduation count.
- **Stop:** `factory kill on [project]`, the dashboard button, or `FACTORY_KILL_SWITCH=1`. Queued
  auto-merges are taken back.
- **Identity:** a GitHub App (recommended; the check is pinned to it) or a token. Setup:
  [docs/github-app.md](docs/github-app.md). `factory doctor` checks the identity, branch rules and CI.
- **Never merges a commit it did not judge:** every merge names the head SHA that was checked.
- **Testing on a repo that cannot be protected:** with `--allow-unprotected-branch on`, gate style
  runs without branch rules. The factory still judges, posts its check and merges only what passes,
  but nothing stops a person merging around it; doctor warns while it is on. Reviews style always
  needs real branch rules.

## Spend

The factory records every model call it pays for: each agent run in the pipeline (failed runs too) and
each AI risk check the gate makes, including a re-check of a PR it has already judged. It only shows
spend; nothing is ever limited or skipped because of cost.

- **Dashboard:** each project's Spend page: the month's total, by kind, by task, and the last 6
  months.
- **CLI:** `factory cost [<project>] [--month YYYY-MM]`.
- **Dollars:** Claude Code reports its own cost. The risk check is priced from a table of Anthropic list
  prices that ships with the factory; add or override models under `prices:` in `factory.yml` (USD per
  million tokens). A call with no known price (for example Codex, which does not say which model it
  used) shows its tokens and "price unknown", never a made-up figure.
- Agent runs from before cost tracking are counted from the cost they already saved.

## Proof of work

Every PR the factory opens ends with a **Proof of work** section, so the approver can decide without
reading all the code. The same section shows on the task's dashboard page.

- **Test receipt:** the test command, pass and fail counts, how long it took, the new or changed tests,
  and the last 40 lines of output. It says which commit it is for, and only when that commit holds
  exactly the files the tests ran on; otherwise it says "The tests did not run on this commit". Files
  the test run itself changed (snapshots, for example) are listed.
- **Plan checklist:** the plan's numbered `## Steps`, each marked ✅ done, ⚠️ changed on purpose (with
  the builder's reason), 🟡 partly done or ❌ not done, with links to the changed lines and the tests that
  show it. The factory checks every claim against the diff and the repository; anything it cannot
  confirm says "not verified". A step not done blocks the PR like any blocking finding; partly done is
  a minor finding. Tasks planned before this feature show "This task's plan has no step list".
- **Screenshots (optional):** for changes to the UI, before and after shots at phone (390px) and
  desktop (1280px) width, taken in a Playwright container. Turn them on with a `proof.screenshots`
  block in the policy (a commented-out example is in [examples/policy.yml](examples/policy.yml); the
  before side starts from a fresh clone, so set `pipeline.install_command` for apps with dependencies): `ui_paths`, `start_command`,
  `port`, and optionally `ready_path`, `image`, `timeout_seconds` (300 by default, for both sides).
  The images are pushed to a `factory/proof` branch in the same repo (never merged), at most 12 per PR,
  removed when the task's PR is merged or closed; the branch is squashed weekly so old images leave
  its history. A screenshot failure is reported in the PR and never holds the task up.

Proof never changes the gate's verdict.

## Post-merge watch

A PR can pass every check and still break the default branch: two PRs that each pass alone, a flaky
test, or CI that only runs after the merge. For every PR the factory judged, in a project whose enforce
identity is set up, it watches the CI you listed (`ci_checks`) on the merge commit for
`revert_watch_hours` (24 by default).

- **Blame.** A check counts against the PR only if it passed just before the merge and fails on the
  merge commit. If there was no result before the merge, the factory says so and does not act.
- **Confirm.** It re-runs the failed GitHub Actions job once (the App needs `actions: write`; `factory
  doctor` warns when it lacks it). A pass on the re-run is logged as flaky. For other CI, the next
  commit on the default branch confirms or clears it.
- **Fixed forward.** Before acting, it checks the default branch again; if the check passes there now,
  it does nothing.
- **Act.** The tier that merged the PR goes back to needing a person. The factory opens a revert PR,
  asks the PR's author and merger to review it, and comments on the original PR (and its Linear issue).
  If the factory merged the PR on its own (`revert: auto`), it also merges the revert on its own once
  the revert's CI passes; otherwise, or if that CI has not passed within 2 hours, a person merges it.
  A merge-queue group of several PRs, or a revert that conflicts with later changes, is only reported.

`revert: ask` always hands the revert to people; `revert: off` turns the watch off. In `observe` mode the
factory only records what it would have done. `factory reverts [<project>]` lists recent watches, and the
dashboard shows them on each PR page ("After the merge") and on the project's Settings page ("Recent reverts").

## Safety properties (tested)

- `observe` writes nothing to GitHub; `advisory` only comments or posts a neutral check; only
  `enforce` merges, and only with its own identity and matching branch rules.
- Policy is read from the default branch, never the PR head.
- LLM output can raise the tier, never lower it; API failure fails closed to `high`.
  The diff is passed as clearly-marked untrusted data, and the model has no tools.
- Each decision is keyed by (project, PR, head SHA, policy hash); a new push or policy re-judges.
- Event log is SHA-256 hash-chained; `factory ledger verify` detects edits.

`npm test` runs 618 tests (plus a Docker test that runs when Docker is up); `npm run typecheck` type-checks.

## Roadmap

| Phase | Adds |
|---|---|
| 0 ✅ | Gate + ledger in observe mode, multi-project, backtesting, graduation report, local `check`, content tripwires |
| 1 ✅ | Individual + team deployments; SQLite or shared Postgres; webhook + poller + durable job queue; `advisory` mode (PR comment or neutral check run); dashboard |
| 2 ✅ (live-tested) | Factory pipeline: tasks from the dashboard or Linear → approved plan → Claude Code / Codex in Docker → review → capped fix loop → PR |
| 3 ✅ (live-tested) | `enforce` for graduated tiers: required check, gate or reviews style, GitHub App or token, merge-queue group checks, kill switch, drop-back |
| 4 ✅ | Cost tracking, proof of work, post-merge watch + auto-revert. GitHub is the only git host for now (more hosts are not planned) |

Phases 2 and 3 were tried live on a demo app: three tasks from the dashboard and from Linear ran from
plan to PR, two low-risk PRs merged with no person, and the kill switch held a third until it was lifted.
