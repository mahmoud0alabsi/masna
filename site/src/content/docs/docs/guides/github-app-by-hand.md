---
title: The GitHub App by hand
description: "For enforce mode, when you set the App up yourself."
---

In enforce mode Masna posts a required check, `masna/gate`, on every pull request and
merges the ones that pass it. It needs its own GitHub identity to do that. A **GitHub App** is the
recommended one: GitHub can then pin the required check to the App, so nobody else can post a passing
`masna/gate`. A token works too (see the end of this page), with that one weakness.

`masna github-app create` above makes this App for you; the rest of this page is for setting one up
by hand. Install it on the repos you want Masna to enforce. Nothing here is tied to one person's account: the App belongs to the
organisation, and Masna reads its id and key from environment variables you name.

## 1. Create the App

Organisation → Settings → Developer settings → GitHub Apps → **New GitHub App**. Or start from
[`examples/github-app-manifest.json`](https://github.com/mahmoud0alabsi/masna/blob/main/examples/github-app-manifest.json) with GitHub's
"create an App from a manifest" flow, after changing the name and the webhook URL.

Permissions (repository unless noted):

| Permission | Access | Why |
|---|---|---|
| Checks | Read & write | post the `masna/gate` check |
| Commit statuses | Read & write | read CI that reports as statuses |
| Contents | Read & write | merge, update a PR branch, read `CODEOWNERS` and the policy |
| Pull requests | Read & write | read reviews and your PR comments, reply to them and resolve their threads, comment on a drop-back, turn on auto-merge, use the merge queue |
| Workflows | Read & write | push a workflow file you approved as a manual step |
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
check has reported and passed.

The dashboard lets you save Enforce mode with no CI listed, for a project that has no CI yet. Masna
then never merges on its own: each pull request waits for a person's approval, and the PR page says
that no CI is listed. A check that GitHub reports as failing or still running holds the merge.

Paths with owners (the policy's `approvals` rules, `CODEOWNERS`) always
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
