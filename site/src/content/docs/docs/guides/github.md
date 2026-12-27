---
title: Connect GitHub
description: "Masna acts as its own bot, never as you."
---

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
[The GitHub App by hand](../../guides/github-app-by-hand/).

**Whose PRs.** On your own machine Masna works only on your PRs and its own: PRs opened by you (`github_login` in
`masna.yml`, or the owner of the App you connected), by its bot, or by one of its tasks.
The repository owner's comments are acted on too. If you use a different account on one repository, set it for that project: Settings, General, "Your
GitHub username" (or `github_login` under the project). Comments from any other account are not acted
on, and the task says when it skipped one.
Collaborators' and bots' PRs (Dependabot, etc.) are left alone. Set a project's `prs: all` to change
that.

Masna works best with its own GitHub identity: one **GitHub App** that it creates for you and
that you install on your account and on any organisation whose repos it works on, the same way you
install the Claude or Linear apps. Once it is set up, everything Masna does on GitHub, for every
project, goes through that App:

- reading pull requests, CI and the repo policy;
- posting the advisory comment or check, and the `masna/gate` check in enforce mode;
- pushing `masna/*` branches, with commits authored by `<app>[bot]`;
- opening, updating and merging pull requests, and reverting a merge that broke main.

So on GitHub it all shows as the bot, never as you, and no personal token is needed.

## Set it up (once, about a minute)

From the dashboard: open **Settings** under **All projects** (Masna's own settings) and its **GitHub** section, choose the bot's
name (and an organisation, if one should own it), and press **Connect GitHub**. If you or your
organisation already made an App, open **Use an App that already exists** and give its App ID and the
path of its key file; Masna checks the key with GitHub before saving. Or from a terminal:

```bash
masna github-app create              # an App owned by your personal account
masna github-app create --org acme   # or one owned by an organisation you administer
```

1. Masna (the dashboard, or a page the command opens) sends GitHub the App's settings (name, the
   permissions below, no webhook). GitHub asks you to confirm the name and press **Create**.
2. GitHub sends you back to Masna, which saves the App's private key to
   `$MASNA_HOME/github-app/<name>.pem` (readable only by you) and writes the App's id and the key's
   path, never the key, to `masna.yml` under `github_app:`.
3. Open the install link it prints, `https://github.com/apps/<name>/installations/new`, and install the
   App on your account and on each organisation, choosing the repos. You can add repos or
   organisations later from the same link.
4. `masna github-app status` lists each project's repo and whether the App is installed there. The
   dashboard's Settings page shows the same, with an **Install** button when it is missing.

**Renaming the bot.** The bot's name is the App's name. Rename it, or change its picture, on the
App's settings page on GitHub (**Rename the bot or change its picture** on Masna's Settings page
links there). Masna picks the new name up by itself, and commits from then on carry it.

**The bot's logo.** GitHub only lets an App's owner set its picture, on the App's settings page, so
Masna suggests one instead: [`dashboard/public/brand/bot-logo.png`](https://github.com/mahmoud0alabsi/masna/blob/main/dashboard/public/brand/bot-logo.png)
(also **Download the bot's picture** on the Settings page). Upload it under **Display information** and
set the badge background to `#14171c`, so every developer's Masna bot looks the same.

**Disconnecting.** **Disconnect** on the same page makes Masna use each project's tokens again.
The App and its key file stay, so you can connect it again.

The App is created as installable on any account, so one App covers your personal repos and every
organisation you belong to. That only means it can be installed elsewhere; it does nothing without the
private key, which stays on your machine. An organisation that only allows its own Apps can use
`--org` to make one it owns.

`MASNA_APP_ID` and `MASNA_APP_PRIVATE_KEY` (a path or the PEM itself) still work and win over
`masna.yml`, which suits a server whose secrets come from a vault.

Without an App, each project keeps using its token env vars (`token_env`, `write_token_env`,
`push_token_env`), and what Masna does shows under that token's account.
