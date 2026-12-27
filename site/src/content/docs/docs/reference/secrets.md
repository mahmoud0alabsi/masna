---
title: The Masna home and secrets
description: "Where Masna keeps things, and the keys it reads."
---

Everything Masna keeps lives in the **Masna home**, `~/.masna` by default. `MASNA_HOME` moves it,
and a folder that already has a `.masna/` (an older clone setup) keeps using that one when you run
`masna` from inside it. In a clone it is git-ignored.

| File | What it holds |
|---|---|
| `masna.yml` | Projects, workflows and settings. Plain YAML with **names** of env vars, never secrets. |
| `.env` | Your secrets, one `NAME=value` per line. Read at start; variables already exported in your shell win. Masna makes it private to you (`chmod 600`) if it is not. Write it with `masna env set NAME` (typed with echo off, never shown), list names with `masna env list`. |
| `ledger.db` | The SQLite database: decisions, tasks, agent runs, spend and the hash-chained event log. |
| `dashboard.key` | The key that signs you in to a dashboard without a password, readable only by you. Delete it and restart Masna to sign every browser out. |
| `github-app/` | The GitHub App's private key, readable only by you. |
| `workspaces/<project>/` | Each project's working copies. Projects never share state. |

The table lists the secrets a solo setup keeps in `.masna/.env`. Each can also be saved on the dashboard, on the **Get started** page or under **Settings > Sign-in and keys**.
The keys for Codex and OpenCode can be saved in the workflow editor (**Edit workflow**) before any
project uses them.

| Variable | Needed for | Where to get it |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude Code agents | **Sign in to Claude** on the dashboard, `masna agent login`, or `claude setup-token` then `masna env set CLAUDE_CODE_OAUTH_TOKEN` (uses your subscription). Or point a project at an API key with `--agent-credential-env ANTHROPIC_API_KEY`. |
| `OPENAI_API_KEY` | Only if a project uses Codex as builder, reviewer or challenger | platform.openai.com/api-keys |
| `OPENCODE_API_KEY` | Only if a project uses OpenCode ([details](../../guides/agents/#opencode)) | opencode.ai/auth |
| `MASNA_BOARD_TOKEN` | Only if your tasks are on a GitHub Projects board | GitHub, Settings, Developer settings, Personal access tokens, Tokens (classic). Tick only `project`. |
| `LINEAR_API_KEY` | Only if you use Linear | Linear, Settings, Security & access, Personal API keys. Give it Read and Write (no Admin), for the project's team only. |
| `MASNA_USER` | Optional: who you approve plans as | Defaults to `git config user.email` |

Masna's own Settings page lists every credential it reads, by name only, with whether each is
set and still needed. A key saved on the dashboard works at once; restart `masna serve` after editing
`.env` by hand or with `masna env set`.
