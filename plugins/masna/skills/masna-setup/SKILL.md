---
name: masna-setup
description: Install, set up, run or repair Masna (مصنع), the local software factory, for one developer, and connect a GitHub repo to it. Use when the person asks to install or set up Masna, add a repo to it, start it, or says Masna or its agents are not working.
---

# Set up Masna

Masna runs on the person's own machine. It turns a written task into a reviewed pull request,
with agents working in Docker. You drive its command line; `masna doctor --json` is the source of
truth for what is missing. Work in a loop: run doctor, fix one thing, run doctor again.

## Rules

- **Never see a secret.** Do not ask for, read, print or paste a token or API key. The person runs
  `claude setup-token` themselves and stores the result with `masna env set NAME`, which reads it
  with echo off. Do not `cat` or `grep` `.masna/.env`; use `masna env list` (names only).
- **Use commands, not hand edits.** Change projects with `masna project add|set`, not by editing
  `.masna/masna.yml`.
- **Ask before anything that leaves this machine or the person's account:** creating or replacing
  the GitHub App, committing or opening a PR in their repo, changing branch protection.
- **Do not claim it works until `masna doctor` says so.** Quote the lines that still fail.
- `masna` is the command after `npm i -g @masna-dev/cli` (or `npm link` in a clone); inside a clone
  `npm run masna -- <args>` works too.

## 1. Prerequisites

Check, and give the person install steps for their OS when something is missing:

```bash
node -v            # 24 or newer
git --version
docker info        # Docker Desktop (or the daemon) must be running
claude --version   # Claude Code CLI, only needed for `claude setup-token`
```

On macOS: `brew install node git` and Docker Desktop; the Claude Code CLI is
`npm install -g @anthropic-ai/claude-code`.

## 2. Install

If `masna --version` fails, install it from npm (the usual way):

```bash
npm i -g @masna-dev/cli # puts `masna` on the PATH; update later with npm update -g @masna-dev/cli
```

To work on Masna itself, use a clone instead:

```bash
git clone https://github.com/mahmoud0alabsi/masna.git && cd masna
npm install
npm run dashboard:build  # builds the dashboard (once, and after pulling dashboard changes)
npm link           # puts `masna` on the PATH
```

Masna's home is `~/.masna` (or `MASNA_HOME`); a clone that already has a `.masna/` folder keeps
using it when `masna` runs from inside the clone.

## 3. Run the setup wizard without prompts

```bash
masna setup --yes [--repo owner/name] [--stack node|python|go|java|rust|dotnet|ruby|php]
```

It creates Masna's folder, adds the repo with the task pipeline on, builds the agents' image when
Docker runs, and prints what is left. It never asks for a secret with `--yes`. If the person
prefers to answer questions themselves, tell them to run `masna setup` in their own terminal.

Pick `--stack` from the repo (see step 6) instead of guessing; `setup` also guesses from the repo's
root files when it can read them.

## 4. Work through doctor

```bash
masna doctor --json
```

Each check has `id`, `project` (`-` for Masna itself), `status` (`ok`, `warn`, `fix`) and, when it
fails, `fix.who` and maybe `fix.command`:

- `who: "cli"`: run `fix.command` yourself.
- `who: "you"`: only the person can do it (a sign-in, a browser, a secret, a setting on GitHub).
  Tell them exactly what to do, in one short message, using
  [references/human-steps.md](references/human-steps.md), then wait and re-run doctor.
- `who: "repo"`: a change to the project's repo; see step 6.

`ok: true` means nothing is broken; `ready: true` means a task can run end to end. Stop when
`ready` is true. For a check you do not recognise, see
[references/troubleshooting.md](references/troubleshooting.md).

## 5. Start Masna

`masna serve` runs in the foreground (dashboard on http://127.0.0.1:4600; the person signs their
browser in by running `masna open` themself, so do not run it for them or print its link). Start it in the
background only if the person agrees, and tell them how to stop it:

```bash
nohup masna serve > .masna/serve.log 2>&1 &
```

Restart it after `masna env set`, since `.env` is read at start. The dashboard's Home page shows the
same checklist under Get started.

## 6. The project's policy file

Each task starts from a fresh checkout and runs the repo's `.masna/policy.yml`
`pipeline.install_command` and `pipeline.test_command`. Doctor reports `policy-test-command` when it
is missing.

1. Get a starter: `masna policy suggest <project> > /tmp/policy.yml`.
2. Check its guesses against the repo itself: the lockfile, `package.json` scripts, `pyproject.toml`,
   the CI workflow in `.github/workflows/` (the most reliable source of the real install and test
   commands). Fix the two commands; see [references/policy.md](references/policy.md).
3. Validate: `masna policy check /tmp/policy.yml`.
4. With the person's OK, put it at `.masna/policy.yml` on a branch of their repo and open a PR (as
   the person, not as Masna's bot). The gate reads the policy only from the default branch, so it
   counts once merged.

## 7. Finish

Run `masna doctor` one last time and tell the person, in a few lines: what you set up, what they
still have to do (if anything), and how to start a first task: on the dashboard, Tasks, New task;
or `masna task new <project> "<title>"`.

## When Masna is broken

Run `masna doctor --json` first. Then look at the newest file in `.masna/logs/` and the serve
output. Common causes are in [references/troubleshooting.md](references/troubleshooting.md): an
agent credential that is not set or is commented out in `.env`, Docker not running, a missing agent
image after a stack change, or the App not installed on the repo.
