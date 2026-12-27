---
title: Troubleshooting
description: "What to check when Masna does not start, or a task stops."
---

## Start with the checks

```bash
masna doctor
```

It names what is wrong and who can fix it. The dashboard shows the same list on **Get started**. With
Docker, run `docker exec -it masna masna doctor`. The desktop app has no `masna` command: use **Get
started**, and **Help > Show Log** for the engine's log.

## Setup and start

| What you see | What to do |
|---|---|
| Docker is not running | Start Docker Desktop or the Docker daemon. On Linux, if it is running, run `sudo usermod -aG docker $USER`, then log out and back in. On Windows, switch Docker to Linux containers. |
| Node is too old | Masna from npm or a clone needs Node 24 or newer. |
| `Masna is already running on …` | One Masna folder runs one engine. Open the address it prints, or stop that one first. |
| Port 4600 is taken | `masna serve --port 4700`. The desktop app picks a free port by itself. |
| The page asks for a sign-in link | Run `masna open` (Docker: `docker exec masna masna open`) in a terminal on the computer Masna runs on. |
| `this sign-in link no longer works` | Links last an hour. Run `masna open` for a new one. |
| The desktop app shows the sign-in page | It joined a Masna that uses another folder. Pick that folder with **Choose Masna Folder**, or run `masna open` for it. |
| `Dashboard without a password only answers on localhost` | Open it as `http://localhost:4600`. To reach it from another machine, set `MASNA_DASHBOARD_PASSWORD`. |
| The agents cannot sign in | Press **Sign in to Claude**, or run `masna agent login`. Check that the line in `.env` is not commented out. A variable exported in your shell wins over `.env`. |
| The agent image is missing | `masna agent build-image`, or **Build the image** on **Get started**. |
| The GitHub App cannot reach the repo | `masna github-app status`, then install the App on that repo. |
| Nobody to approve plans as | Set `git config --global user.email`, or `masna env set MASNA_USER`, then restart Masna. |
| macOS or Windows blocks the app | The apps are not signed yet. See [the desktop app](../../guides/desktop/). |

## A task is Stuck

A step that fails is tried twice, a minute apart. After that the task is marked **Stuck** and shows the
reason. **Retry** runs that step again.

| The reason says | What to do |
|---|---|
| The default branch is not protected | Protect it on GitHub (require a pull request), or turn on **Push to an unprotected branch** in the project's settings. Then **Retry**. |
| An agent timed out | An agent run has 20 minutes. Make the task smaller, or raise the time limit in the project's settings. |
| An agent failed | Open the run in the task's **Timeline** tab. Sign-in problems, usage limits and unknown model names show there. |
| Review found blocking problems after the fix rounds | A draft pull request is open. Fix it yourself, press **Retry** for more rounds, or **Give the agents a hint**. |
| CI still fails, or a conflict was not resolved | Fix it on the pull request. Green CI reopens the task. |

## Tests fail although they pass for you

Every task starts from a fresh checkout inside a container:

- **A command is "not found":** the policy needs an `install_command`, such as `npm ci`.
- **The tool is missing:** pick the right [stack](../../guides/projects/#stacks-the-toolchain-agents-and-tests-run-in),
  or your own base image.
- **The tests need a secret or a service:** none is there. Point `test_command` at the tests that run
  without one, and let your CI run the rest.

## Masna ignored something

| What it ignored | Check |
|---|---|
| A comment on a pull request | Only your own comments count, after the newest one is two minutes old. The workflow needs `fix_pr_comments` (on in Careful). If you use another GitHub account on that repo, set `github_login`. |
| A Linear issue | It needs the `masna` label and must be yours. The Tasks page lists the ones left alone. See [Linear](../../guides/linear/). |
| A card on a board | It must be in **Ready for Masna**. See [GitHub boards](../../guides/boards/). |
| Someone else's pull request | On your own machine Masna works only on your pull requests and its own. |

## Pull requests stay blocked after you stop using Masna

In `enforce` mode your branch rules require the `masna/gate` check, and only a running Masna posts it.
Remove that required check in the repository's branch settings on GitHub.

## Still stuck

[Open an issue](https://github.com/mahmoud0alabsi/masna/issues) with your version (`masna --version`,
or **Settings > This computer**), what you did, and the output of `masna doctor`. Read a log before you
attach it and remove anything private. For a security problem, report it
[privately](https://github.com/mahmoud0alabsi/masna/security/advisories/new).
