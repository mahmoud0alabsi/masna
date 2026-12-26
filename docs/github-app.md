# Masna's GitHub App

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
Masna suggests one instead: [`dashboard/public/brand/bot-logo.png`](../dashboard/public/brand/bot-logo.png)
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

---

# Enforce mode with the App (details)

In enforce mode Masna posts a required check, `masna/gate`, on every pull request and
merges the ones that pass it. It needs its own GitHub identity to do that. A **GitHub App** is the
recommended one: GitHub can then pin the required check to the App, so nobody else can post a passing
`masna/gate`. A token works too (see the end of this page), with that one weakness.

`masna github-app create` above makes this App for you; the rest of this page is for setting one up
by hand. Install it on the repos you want Masna to enforce. Nothing here is tied to one person's account: the App belongs to the
organisation, and Masna reads its id and key from environment variables you name.

## 1. Create the App

Organisation → Settings → Developer settings → GitHub Apps → **New GitHub App**. Or start from
[`examples/github-app-manifest.json`](../examples/github-app-manifest.json) with GitHub's
"create an App from a manifest" flow, after changing the name and the webhook URL.

Permissions (repository unless noted):

| Permission | Access | Why |
|---|---|---|
| Checks | Read & write | post the `masna/gate` check |
| Commit statuses | Read & write | read CI that reports as statuses |
| Contents | Read & write | merge, update a PR branch, read `CODEOWNERS` and the policy |
| Pull requests | Read & write | read reviews and your PR comments, reply to them and resolve their threads, comment on a drop-back, turn on auto-merge, use the merge queue |
| Administration | Read | read classic branch protection, so `masna doctor` can check it |
| Members (organisation) | Read | expand a team named in `CODEOWNERS` to its people |
| Metadata | Read | always required |

Events to subscribe to: **Pull request, Pull request review, Check run, Check suite, Status, Push,
Merge group**.

Webhook URL: `https://<your Masna>/webhook/github`, with the same secret as
`MASNA_WEBHOOK_SECRET`. On an individual machine without a public URL, leave webhooks off: Masna
polls.

An App created by hand can stay **private** (only installable on its owner's account); then make one per owner.

## 2. Keep the key out of the config

Generate a private key on the App's page. GitHub downloads a `.pem` file. Store it in your secret
store or on the server's disk with tight permissions. Then give Masna two environment
variables:

```bash
export MASNA_APP_ID=123456                        # the App ID shown on the App's page
export MASNA_APP_PRIVATE_KEY=/etc/masna/app.pem   # a path to the .pem, or the key text itself
```

`masna.yml` holds only the **names** of these variables (defaults above; change them with
`--app-id-env` and `--app-key-env`). The key itself never goes in `masna.yml` or in git.

## 3. Install it and set the branch rules

Install the App on each repo. Then, on the default branch (a ruleset or classic branch protection):

**Gate style** (the default: Masna merges):
- Require the status check `masna/gate`, and pick the App as its expected source.
- Turn **off** "Require a pull request review before merging". Masna's check decides whose
  approval is needed: the policy's `approvals` rules, `CODEOWNERS`, and anyone with write access for
  the rest.
- Without a merge queue: turn on "Require branches to be up to date before merging".
- With a merge queue: add `merge_group` to the triggers of every CI workflow Masna waits for.

**Reviews style** (GitHub merges, through its auto-merge):
- Keep "Require a pull request review before merging" on, and require `masna/gate`.
- Turn on "Allow auto-merge" in the repo settings.

## 4. Point Masna at it

```bash
masna project set web --mode enforce --ci-check test --ci-check lint
masna doctor          # says exactly what is missing: env vars, permissions, branch rules, CI names
masna enforce web     # every tier needs a person until it graduates
```

Enforce mode needs at least one `--ci-check`: Masna never treats CI as green until every listed
check has reported and passed. Paths with owners (the policy's `approvals` rules, `CODEOWNERS`) always
need those owners' approval, even when their tier auto-merges.

Each tier (low, medium) needs a person until it **graduates**: 30 settled PRs it would have merged,
no reverts, and at most 1.5% drawing a change request. Then a person switches it on:
`masna enforce web --auto low`, or the button on the project page. High risk always needs a person.
The first revert of a PR Masna merged alone sends its tier back to needing a person.

## Stopping it

```bash
masna kill on          # every project: nothing merges without a person
masna kill on web      # one project
masna kill off         # resume
```

The dashboard has the same controls (**Stop auto-merging** in Settings, for one project or for all of them). Setting
`MASNA_KILL_SWITCH=1` in Masna's environment stops it too, and wins over everything else.
A running Masna notices a stop within about 30 seconds, even with polling off: queued PRs that
passed without a person are taken out of the merge queue or have GitHub auto-merge turned off. If
GitHub refuses, Masna tries again (up to 5 times) and records each failure.

## If Masna is down

Pull requests wait: the required check stays pending. In an emergency, a repo admin can **bypass**
the branch rules to merge (rulesets: add the admin role to the bypass list; classic protection:
leave "Do not allow bypassing the above settings" off). Every bypass shows in the repo's audit log.
When Masna is back, it judges whatever is still open.

## Leaving enforce mode

`masna project set web --mode observe` stops all merging at once. While the branch rules still
require `masna/gate`, Masna keeps posting it (passing once a person approves), so
open PRs are not stuck. Remove the requirement from the branch rules to finish; `masna doctor` will
remind you.

## Using a token instead

`masna project set web --identity token --enforce-token-env MASNA_ENFORCE_TOKEN`. Use a
fine-grained token for the repo with Contents, Pull requests, Commit statuses: read & write, and
Administration: read. The check is then a commit status, and GitHub cannot pin it to Masna:
anyone with write access could post a passing `masna/gate`. Masna notices such a
status and posts its own again, but a person could merge in the moment between. `masna doctor`
warns about this. Prefer the App for a team.
