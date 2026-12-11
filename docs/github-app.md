# Enforce mode: the GitHub App

In enforce mode the factory posts a required check, `software-factory/gate`, on every pull request and
merges the ones that pass it. It needs its own GitHub identity to do that. A **GitHub App** is the
recommended one: GitHub can then pin the required check to the App, so nobody else can post a passing
`software-factory/gate`. A token works too (see the end of this page), with that one weakness.

Create one App per organisation (or per person, for a personal account) and install it on the repos
you want the factory to enforce. Nothing here is tied to one person's account: the App belongs to the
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

Webhook URL: `https://<your factory>/webhooks/github`, with the same secret as
`FACTORY_WEBHOOK_SECRET`. On an individual machine without a public URL, leave webhooks off: the
factory polls.

Keep the App **private** (only installable on your organisation).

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
