---
title: Projects and stacks
description: "Add a repo, and pick the toolchain its agents run in."
---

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
[example policy](https://github.com/mahmoud0alabsi/masna/blob/main/examples/policy.yml) with install and test commands guessed from the repo's root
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
