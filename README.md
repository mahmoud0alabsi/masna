<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.png">
  <img src="docs/brand/banner-light.png" alt="Masna (مصنع). Agents ship fast. Your rules decide what you review.">
</picture>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a> ·
  <a href="#workflows"><b>Workflows</b></a> ·
  <a href="#documentation"><b>Documentation</b></a> ·
  <a href="#contributing"><b>Contributing</b></a>
</p>

**Masna** (مصنع, Arabic for "factory") is a software factory that runs on your own machine. It turns a
written request into a reviewed pull request. It plans the change, waits for you to
approve the plan, builds it with Claude Code, Codex or OpenCode in a Docker sandbox, runs your tests and your
CI, has agents review the result, fixes what they find, and opens a PR. After that it keeps going:
it fixes failing CI, answers review comments, resolves merge conflicts, and, once the record shows a
risk tier is safe, merges low-risk work on its own and watches main after every merge.

It is built for **one developer first**. It runs on your laptop, keeps its database in a single
file, serves its dashboard on `localhost`, and acts on GitHub as its own bot, never as you.

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/showcase-dark.png">
  <img src="docs/screenshots/showcase-light.png" alt="Masna's dashboard: a task waiting for your review in front, with the Inbox and the Workflow page behind it">
</picture>

<p align="center"><sub><b>Inbox</b> only what waits for you &nbsp;·&nbsp; <b>A task</b> why it needs you, what to read, the proof &nbsp;·&nbsp; <b>Workflow</b> every step and who acts</sub></p>

> **Agents propose, deterministic code decides.** The merge rules live in your repo, are read from
> the default branch only, and can only be loosened by a reviewed change. An AI can raise a PR's risk,
> never lower it.
## What it does

| | |
|---|---|
| **Tasks to PRs** | Write a task on the dashboard, the CLI, in Linear or on a GitHub Projects board. Masna plans it, you approve the plan, agents build, test and review it, and it opens a PR with a proof of work. |
| **Merge gate** | Every PR (yours and its own) is judged against a policy in your repo: risk tier per path, size limits, tripwires, CI. The verdict is recorded in a tamper-evident ledger. |
| **Keeps PRs moving** | Failing CI gets fix rounds, review comments on its PRs get fixed, and merge conflicts with main get resolved, each with a cap before it hands the PR back to you. |
| **Earned auto-merge** | Starts in observe mode. When a tier has enough clean history, you switch it on and Masna merges that tier itself. High risk always needs you. |
| **Watches main** | After a merge it watches CI on the default branch and opens (or merges) a revert if the merge broke it. |
| **Tests first** | An agent can write the tests before the code, and Masna locks them so the builder cannot weaken them. |
| **Learns your repo** | Agents follow the rules in your repo's `MASNA.md`, and Masna keeps notes from finished tasks for the next ones. |
| **Cuts your review** | An Inbox of only what waits for you. Each task says why it needs you, which lines to read and which are proven by tests, and lets you send findings back to be fixed. |
| **Shows its work** | Every step, agent run, verdict and dollar spent, a watchable agent run, and Insights on what merged without you and how long your reviews take. |

## Quick start

### On a Mac: the app

You need an Apple silicon Mac (M1 or newer), **Docker** (the agents run in containers), **git**, and a Claude
subscription or API key. No terminal and no Node.

1. **[Download Masna for Mac](https://github.com/mahmoud0alabsi/masna/releases/latest/download/Masna-mac-arm64.dmg)**,
   open it and drag Masna onto Applications.
2. Open Masna. It is not signed with Apple yet, so macOS stops it once: click **Done**, then
   **Open Anyway** in **System Settings > Privacy & Security**.
3. Follow **Get started**, the first page it opens: it signs in to Claude, connects GitHub, adds your repo and
   builds the agents' image, each with a button.
   On a first launch it also offers a short tour of an example project, before you set anything up.

Closing the window leaves Masna working in the menu bar. More: [the desktop app](https://mahmoud0alabsi.github.io/masna/docs/guides/desktop/).

### On Linux: the app

For Ubuntu, Debian, Linux Mint and others that use `.deb` files. You need the same as on a Mac.

1. Download **[Masna for Linux](https://github.com/mahmoud0alabsi/masna/releases/latest/download/Masna-linux-x64.deb)**
   ([for ARM](https://github.com/mahmoud0alabsi/masna/releases/latest/download/Masna-linux-arm64.deb)),
   open it and click **Install**.
2. Open Masna from your applications and follow **Get started**.

### On Windows: the app (beta)

You need Windows 10 or 11, **[Docker Desktop](https://www.docker.com/products/docker-desktop/)**,
**[Git](https://git-scm.com/download/win)**, and a Claude subscription or API key.

1. Download **[Masna for Windows](https://github.com/mahmoud0alabsi/masna/releases/latest/download/Masna-windows-x64.exe)**
   and open it. It is not signed yet, so Windows stops it once: click **More info**, then **Run anyway**.
2. Open Masna from the Start menu and follow **Get started**.

It is new and little used: [what to know](https://mahmoud0alabsi.github.io/masna/docs/guides/desktop/#windows-is-a-beta), and
[tell us what breaks](https://github.com/mahmoud0alabsi/masna/issues).

### With npm (Mac or Linux)

You need **Node 24 or newer**, **Docker** (the agents run in containers), **git**, and a Claude
subscription or API key.

```bash
npm i -g @masna-dev/cli         # installs the `masna` command
masna setup                     # walks you through the rest, asking only what it needs
masna serve                     # dashboard at http://127.0.0.1:4600
masna open                      # in a second terminal: signs your browser in
```

Your config, secrets and workspaces live in `~/.masna`. Update with `npm update -g @masna-dev/cli`;
`masna doctor` tells you when a new version is out. Next: [after you install](#after-you-install).

### With Docker (no Node needed)

You need **Docker** and a Claude subscription or API key. In any empty folder:

```bash
curl -fsSLO https://raw.githubusercontent.com/mahmoud0alabsi/masna/main/compose.yaml
export MASNA_USER=you@example.com          # the email you approve plans as
docker compose run --rm --service-ports masna setup   # once: asks only what it needs
docker compose up -d                        # dashboard at http://127.0.0.1:4600
docker exec masna masna open                # prints the link that signs your browser in
```

Masna's commands run in the container: `docker exec -it masna masna doctor` (or
`alias masna='docker exec -it masna masna'`). Update with `docker compose pull && docker compose up -d`.
Your config, secrets and workspaces stay in `~/.masna`. How it works, and the one rule that matters
(the folder is mounted at the same path on both sides): [Run with Docker](https://mahmoud0alabsi.github.io/masna/docs/guides/docker/).

### From a clone (to work on Masna)

You need **Node 24 or newer**, **Docker** (for the agents' sandboxes), **git**, and a Claude
subscription or API key.

```bash
git clone https://github.com/mahmoud0alabsi/masna.git && cd masna
npm install
npm run dashboard:build         # builds the dashboard (once, and after pulling dashboard changes)
npm link                        # puts the `masna` command on your PATH
```

Then run `masna setup` and `masna serve` as above. Without `npm link`, use `npm run masna -- setup`.

### After you install

`masna setup` checks your machine, creates Masna's folder, creates Masna's GitHub App in your
browser, adds your repo with the task pipeline on, builds the agents' image and signs the agents in
to Claude (`masna agent login`, or a token from `claude setup-token`; kept in `~/.masna/.env`). It is
safe to run again: it skips what is done.

Then:

1. Add a `.masna/policy.yml` to your repo, so tasks know how to install and test it:
   **Get started** on the dashboard opens a pull request for it, or `masna policy suggest <project>` prints a
   starter guessed from the repo (see [Projects](https://mahmoud0alabsi.github.io/masna/docs/guides/projects/#projects)).
2. Run `masna doctor` until it says **Ready**. The dashboard shows the same list on its **Get started**
   page, with a button for each step.
3. Press **New task**, describe the change, and approve the plan when it reaches your **Inbox**.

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

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/figures/task-journey-dark.svg">
  <img src="docs/figures/task-journey-light.svg" alt="How a task runs: you ask, an agent plans, you approve; in Careful an agent writes the tests first; an agent builds, Masna tests, an agent reviews and fixes until it is clean; then a pull request, the gate, the merge and a watch on main">
</picture>

1. **Plan.** An agent reads your repo and writes a plan. You approve it, or ask for a new one.
2. **Build.** An agent makes the change in its own Docker container, then Masna runs your tests.
3. **Review.** Another agent reviews the change, plus any [specialists](https://mahmoud0alabsi.github.io/masna/docs/concepts/merge-gate/#specialist-reviewers)
   your policy names for its risk. Blocking findings go back to be fixed, up to a limit.
4. **Pull request.** Masna's bot opens it with [a short description](https://mahmoud0alabsi.github.io/masna/docs/concepts/how-a-task-runs/#the-pr-description)
   (verdict, what it's for, what needs you) and a [proof of work](https://mahmoud0alabsi.github.io/masna/docs/concepts/how-a-task-runs/#proof-of-work):
   the test receipt and the plan checked against the diff.
5. **Keep it moving.** Failing CI and merge conflicts get fix rounds. Your review comments do too, in
   the Careful workflow, and Masna replies to each with the commit that fixed it.
6. **Merge and watch.** The [merge gate](https://mahmoud0alabsi.github.io/masna/docs/concepts/merge-gate/) judges the risk. You merge, or Masna does
   for tiers you switched on, and then it watches main and reverts a merge that broke it.

Every step in detail: [How a task runs](https://mahmoud0alabsi.github.io/masna/docs/concepts/how-a-task-runs/).

### On your pull requests

Masna comments as its own bot. On a PR you open, it can post a review with each finding's severity, and
the gate's verdict with the reasons for it:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pr-comments-dark.png">
  <img src="docs/screenshots/pr-comments-light.png" alt="Example pull request with two comments from Masna's bot: a review with a table of two findings, and the gate's verdict, Needs human review, with its reasons">
</picture>

<sub>Example with made-up data. The review needs the Review only workflow or `review_own_prs`; the gate's
comment needs `advisory` [mode](https://mahmoud0alabsi.github.io/masna/docs/concepts/merge-gate/#modes-per-project).</sub>

## Main components

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/figures/components-dark.svg">
  <img src="docs/figures/components-light.svg" alt="Main components: the dashboard and the masna command drive the engine on your machine, which keeps its records in .masna/, starts agents in Docker containers, and talks to GitHub and Linear">
</picture>

| Component | What it does | Where |
|---|---|---|
| **Engine and CLI** | The `masna` command, the job worker, the API and the task pipeline | `src/` |
| **Dashboard** | The Inbox, tasks with their diff and proof, workflow, insights and settings, on `localhost` | `dashboard/` |
| **Agents** | Claude Code, Codex or OpenCode, one Docker container per run, with no GitHub or Linear token inside | `src/agents/` |
| **Merge gate** | Judges each PR against the policy in your repo, without an AI making the decision | `src/gate.ts`, `src/policy.ts` |
| **Ledger** | One SQLite file with every decision, run and cost, in a tamper-evident log | `src/ledger.ts` |
| **GitHub App** | Masna's own bot identity, so nothing is done in your name | [Connect GitHub](https://mahmoud0alabsi.github.io/masna/docs/guides/github/) |

## Workflows

Each project picks a preset, and you can change any setting on top of it. **Standard** is the default.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/figures/workflow-presets-dark.svg">
  <img src="docs/figures/workflow-presets-light.svg" alt="Which steps each preset runs. Standard: plan, approval, build, one review, 2 fix rounds, PR, 2 CI fix rounds. Careful: every step, with 3 rounds. Fast: approval only when a plan is not low risk, 1 round. Review only: two reviewers on the PRs you open">
</picture>

All settings, tests written first, and a model and effort for each step: [Workflows](https://mahmoud0alabsi.github.io/masna/docs/concepts/workflows/).

## Safety

- **It starts by watching.** In `observe` mode, the default, the gate writes nothing to GitHub.
- **AI can raise risk, never lower it.** The policy is read from the default branch, never from the PR.
- **Agents are boxed in.** Each gets one task's working copy and one credential.
- **High risk always needs you.** Masna merges only tiers you switched on, and only the commit it judged.
- **You can stop it at once** with `masna kill on` or the kill switch on the dashboard.

The full list: [safety properties](https://mahmoud0alabsi.github.io/masna/docs/concepts/how-a-task-runs/#safety-properties).

## Documentation

The docs are at **[mahmoud0alabsi.github.io/masna/docs](https://mahmoud0alabsi.github.io/masna/docs/)**, with search. Start with:

| Page | What is in it |
|---|---|
| [How a task runs](https://mahmoud0alabsi.github.io/masna/docs/concepts/how-a-task-runs/) | Every step, proof of work, safety properties |
| [Install](https://mahmoud0alabsi.github.io/masna/docs/start/install/) | Mac, Linux, Windows, npm, Docker or a clone |
| [Workflows](https://mahmoud0alabsi.github.io/masna/docs/concepts/workflows/) | Presets, every setting, the Plan stage, test first |
| [The merge gate](https://mahmoud0alabsi.github.io/masna/docs/concepts/merge-gate/) | The policy file, modes, specialist reviewers |
| [Projects and stacks](https://mahmoud0alabsi.github.io/masna/docs/guides/projects/) | Setting up from the dashboard, adding repos, toolchains |
| [Connect GitHub](https://mahmoud0alabsi.github.io/masna/docs/guides/github/) | Masna's own bot and GitHub App |
| [The desktop app](https://mahmoud0alabsi.github.io/masna/docs/guides/desktop/) | The app on a Mac, Linux or Windows |
| [Commands](https://mahmoud0alabsi.github.io/masna/docs/reference/cli/) | Every command and environment variable |

Their source is in [site/src/content/docs/docs/](site/src/content/docs/docs). For maintainers: [Releasing](docs/releasing.md) and
[Security scanning](docs/security-scanning.md).

## Contributing

Bug reports, ideas and pull requests are welcome. For anything bigger than a small fix, open an issue
first. [CONTRIBUTING.md](CONTRIBUTING.md) has the development setup, the conventions and the terms for
contributions.

## License

Copyright (C) 2026 Mahmoud Alabsi

Masna is licensed under the [GNU Affero General Public License v3.0](LICENSE). You can use, change and
share it for free. If you distribute a changed version, or let others use one over a network, you must
offer them its source code under the same license.
