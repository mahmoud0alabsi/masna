# The factory's GitHub App

The factory works best with its own GitHub identity: one **GitHub App** that it creates for you and
that you install on your account and on any organisation whose repos it works on, the same way you
install the Claude or Linear apps. Once it is set up, everything the factory does on GitHub, for every
project, goes through that App:

- reading pull requests, CI and the repo policy;
- posting the advisory comment or check, and the `software-factory/gate` check in enforce mode;
- pushing `factory/*` branches, with commits authored by `<app>[bot]`;
- opening, updating and merging pull requests, and reverting a merge that broke main.

So on GitHub it all shows as the bot, never as you, and no personal token is needed.

## Set it up (once, about a minute)

From the dashboard: open **Settings** in the header (the factory's own settings), choose the bot's
name (and an organisation, if one should own it), and press **Connect GitHub**. If you or your
organisation already made an App, open **Use an App that already exists** and give its App ID and the
path of its key file; the factory checks the key with GitHub before saving. Or from a terminal:

```bash
factory github-app create              # an App owned by your personal account
factory github-app create --org acme   # or one owned by an organisation you administer
```

1. The factory (the dashboard, or a page the command opens) sends GitHub the App's settings (name, the
   permissions below, no webhook). GitHub asks you to confirm the name and press **Create**.
2. GitHub sends you back to the factory, which saves the App's private key to
   `$FACTORY_HOME/github-app/<name>.pem` (readable only by you) and writes the App's id and the key's
   path, never the key, to `factory.yml` under `github_app:`.
3. Open the install link it prints, `https://github.com/apps/<name>/installations/new`, and install the
   App on your account and on each organisation, choosing the repos. You can add repos or
   organisations later from the same link.
4. `factory github-app status` lists each project's repo and whether the App is installed there. The
   dashboard's Settings page shows the same, with an **Install** button when it is missing.

**Renaming the bot.** The bot's name is the App's name. Rename it, or change its picture, on the
App's settings page on GitHub (**Rename the bot or change its picture** on the factory's Settings page
links there). The factory picks the new name up by itself, and commits from then on carry it.

**The bot's logo.** GitHub only lets an App's owner set its picture, on the App's settings page, so
the factory suggests one instead: [`dashboard/public/brand/bot-logo.png`](../dashboard/public/brand/bot-logo.png)
(also **Download the bot's logo** on the Settings page). Upload it under **Display information** and
set the badge background to `#0f1a1f`, so every developer's factory bot looks the same.

**Disconnecting.** **Disconnect** on the same page makes the factory use each project's tokens again.
The App and its key file stay, so you can connect it again.

The App is created as installable on any account, so one App covers your personal repos and every
organisation you belong to. That only means it can be installed elsewhere; it does nothing without the
private key, which stays on your machine. An organisation that only allows its own Apps can use
`--org` to make one it owns.

`FACTORY_APP_ID` and `FACTORY_APP_PRIVATE_KEY` (a path or the PEM itself) still work and win over
`factory.yml`, which suits a server whose secrets come from a vault.

Without an App, each project keeps using its token env vars (`token_env`, `write_token_env`,
`push_token_env`), and what the factory does shows under that token's account.

---

# Enforce mode with the App (details)

In enforce mode the factory posts a required check, `software-factory/gate`, on every pull request and
merges the ones that pass it. It needs its own GitHub identity to do that. A **GitHub App** is the
recommended one: GitHub can then pin the required check to the App, so nobody else can post a passing
`software-factory/gate`. A token works too (see the end of this page), with that one weakness.

`factory github-app create` above makes this App for you; the rest of this page is for setting one up
by hand. Install it on the repos you want the factory to enforce. Nothing here is tied to one person's account: the App belongs to the
organisation, and the factory reads its id and key from environment variables you name.

## 1. Create the App

Organisation → Settings → Developer settings → GitHub Apps → **New GitHub App**. Or start from
[`examples/github-app-manifest.json`](../examples/github-app-manifest.json) with GitHub's
"create an App from a manifest" flow, after changing the name and the webhook URL.

Permissions (repository unless noted):

| Permission | Access | Why |
|---|---|---|
| Checks | Read & write | post the `software-factory/gate` check |
| Commit statuses | Read & write | read CI that reports as statuses |
| Contents | Read & write | merge, update a PR branch, read `CODEOWNERS` and the policy |
| Pull requests | Read & write | read reviews, comment on a drop-back, turn on auto-merge, use the merge queue |
| Administration | Read | read classic branch protection, so `factory doctor` can check it |
| Members (organisation) | Read | expand a team named in `CODEOWNERS` to its people |
| Metadata | Read | always required |

Events to subscribe to: **Pull request, Pull request review, Check run, Check suite, Status, Push,
Merge group**.

Webhook URL: `https://<your factory>/webhook/github`, with the same secret as
`FACTORY_WEBHOOK_SECRET`. On an individual machine without a public URL, leave webhooks off: the
factory polls.

An App created by hand can stay **private** (only installable on its owner's account); then make one per owner.

## 2. Keep the key out of the config

Generate a private key on the App's page. GitHub downloads a `.pem` file. Store it in your secret
store or on the server's disk with tight permissions. Then give the factory two environment
variables:

```bash
export FACTORY_APP_ID=123456                          # the App ID shown on the App's page
export FACTORY_APP_PRIVATE_KEY=/etc/factory/app.pem   # a path to the .pem, or the key text itself
```

`factory.yml` holds only the **names** of these variables (defaults above; change them with
`--app-id-env` and `--app-key-env`). The key itself never goes in `factory.yml` or in git.

## 3. Install it and set the branch rules

Install the App on each repo. Then, on the default branch (a ruleset or classic branch protection):

**Gate style** (the default: the factory merges):
- Require the status check `software-factory/gate`, and pick the App as its expected source.
- Turn **off** "Require a pull request review before merging". The factory's check decides whose
  approval is needed: the policy's `approvals` rules, `CODEOWNERS`, and anyone with write access for
  the rest.
- Without a merge queue: turn on "Require branches to be up to date before merging".
- With a merge queue: add `merge_group` to the triggers of every CI workflow the factory waits for.

**Reviews style** (GitHub merges, through its auto-merge):
- Keep "Require a pull request review before merging" on, and require `software-factory/gate`.
- Turn on "Allow auto-merge" in the repo settings.

## 4. Point the factory at it

```bash
factory project set web --mode enforce --ci-check test --ci-check lint
factory doctor          # says exactly what is missing: env vars, permissions, branch rules, CI names
factory enforce web     # every tier needs a person until it graduates
```

Enforce mode needs at least one `--ci-check`: the factory never treats CI as green until every listed
check has reported and passed. Paths with owners (the policy's `approvals` rules, `CODEOWNERS`) always
need those owners' approval, even when their tier auto-merges.

Each tier (low, medium) needs a person until it **graduates**: 30 settled PRs it would have merged,
no reverts, and at most 1.5% drawing a change request. Then a person switches it on:
`factory enforce web --auto low`, or the button on the project page. High risk always needs a person.
The first revert of a PR the factory merged alone sends its tier back to needing a person.

## Stopping it

```bash
factory kill on          # every project: nothing merges without a person
factory kill on web      # one project
factory kill off         # resume
```

The dashboard has the same controls ("Stop all auto-merging" on the overview). Setting
`FACTORY_KILL_SWITCH=1` in the factory's environment stops it too, and wins over everything else.
A running factory notices a stop within about 30 seconds, even with polling off: queued PRs that
passed without a person are taken out of the merge queue or have GitHub auto-merge turned off. If
GitHub refuses, the factory tries again (up to 5 times) and records each failure.

## If the factory is down

Pull requests wait: the required check stays pending. In an emergency, a repo admin can **bypass**
the branch rules to merge (rulesets: add the admin role to the bypass list; classic protection:
leave "Do not allow bypassing the above settings" off). Every bypass shows in the repo's audit log.
When the factory is back, it judges whatever is still open.

## Leaving enforce mode

`factory project set web --mode observe` stops all merging at once. While the branch rules still
require `software-factory/gate`, the factory keeps posting it (passing once a person approves), so
open PRs are not stuck. Remove the requirement from the branch rules to finish; `factory doctor` will
remind you.

## Using a token instead

`factory project set web --identity token --enforce-token-env FACTORY_ENFORCE_TOKEN`. Use a
fine-grained token for the repo with Contents, Pull requests, Commit statuses: read & write, and
Administration: read. The check is then a commit status, and GitHub cannot pin it to the factory:
anyone with write access could post a passing `software-factory/gate`. The factory notices such a
status and posts its own again, but a person could merge in the moment between. `factory doctor`
warns about this. Prefer the App for a team.
