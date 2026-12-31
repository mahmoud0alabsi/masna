---
title: policy.yml
description: "Every rule your repository can set."
---

`.masna/policy.yml` is committed to your repository. It says how risky a change is, what needs a person,
and how to test it. Masna reads it from the **default branch**, never from the pull request being judged,
and any change to it needs you.

Check a file before you commit it:

```bash
masna policy check .masna/policy.yml
masna policy suggest web          # print a starter for a project
```

A key Masna does not know is ignored, so read the counts `check` prints to catch a typing mistake.
The [example policy](https://github.com/mahmoud0alabsi/masna/blob/main/examples/policy.yml) is a good
starting point.

## Basics

| Key | Default | What it does |
|---|---|---|
| `version` | required, `1` | The format of the file. |
| `default_tier` | `high` | The risk of a file no rule covers. |
| `require_checks` | `true` | A pull request with no CI checks cannot merge on its own. |
| `always_human_authors` | `[]` | GitHub usernames whose pull requests always need a person. |

## `rules`

```yaml
rules:
  - { name: docs, paths: ["docs/**", "**/*.md"], tier: low }
  - { name: app,  paths: ["src/**"], exclude: ["**/*.test.*"], tier: medium }
```

`name`, `paths` and `tier` (`low`, `medium`, `high`) are required. A file matched by several rules takes
the riskiest tier, and a pull request takes the riskiest tier of its files. Paths are glob patterns, and
`**` also matches files and folders that start with a dot.

## `tripwires`

Any match means a person decides.

```yaml
tripwires:
  - { name: database, paths: ["**/migrations/**"], reason: schema changes }
content_tripwires:
  - { name: raw-sql, added: '(?i)drop\s+table', paths: ["src/**"], reason: destructive SQL }
```

`content_tripwires` test each **added line** with a regular expression. `(?i)` at the start ignores case.
Some tripwires are [built in](../../concepts/merge-gate/#the-gate-and-the-policy-file) and always apply.

## `size_limits` and `auto_merge`

```yaml
size_limits:
  low:    { max_lines: 200, max_files: 10 }
  medium: { max_lines: 600, max_files: 25 }
auto_merge: { low: auto, medium: human }
```

A change over its tier's limit moves up a tier. Lines are additions plus deletions. `auto_merge` is
`auto` or `human`, and both tiers start as `human`. `high` is always `human`.

## `pipeline`

```yaml
pipeline:
  install_command: npm ci
  test_command: npm test
```

Both run in a container on a fresh checkout. Without `test_command`, Masna runs no tests.

`check_commands` is an optional list, such as `["npm run lint", "npm run build"]`. When a plan step
asks for one of them, Masna runs it during review and counts a pass as proof that the step was done.

When no test ran, the task and the pull request show the tests as **skipped** with the reason, not as
passed. Masna knows the "no tests" messages of common runners. For anything else, have the command
print a line `MASNA_SKIP: reason` and exit 0.

### Databases and caches for the tests

`services` are started beside each install and test run, on a private network, and removed after it, so
every run finds them empty. A test reaches each one by its name. `env` holds the variables those runs
get. Both are read from the default branch, like the rest of the policy.

```yaml
pipeline:
  test_command: uv run pytest
  services:
    postgres:
      image: postgres:18
      env: { POSTGRES_USER: app, POSTGRES_PASSWORD: test-only, POSTGRES_DB: app }
      ready: pg_isready -h 127.0.0.1 -U app   # optional: succeeds once it takes connections
    redis:
      image: redis:8-alpine
      ready: redis-cli ping
  env:
    DATABASE_URL: postgres://app:test-only@postgres:5432/app
    REDIS_URL: redis://redis:6379/0
```

Up to five services, each limited to 1 GB of memory. Without `ready`, a service counts as ready once
its container runs. If one is not ready within 90 seconds, the task stops and says why. The values here
are in your repository, so use passwords made for tests only. Screenshots do not start services.

## `people` and `approvals`

Name who must approve changes to some paths.

```yaml
people:
  sam: { github: sam-dev, linear: sam@example.com }
approvals:
  - { paths: ["billing/**"], approvers: [sam] }
```

- `linear` is an email. It identifies the person in Linear, and on the dashboard and CLI, where it must
  match the email you approve as.
- `github` is a username. It is the one that counts for reviews on a pull request.
- A plan that touches these paths waits for one of its approvers. In `enforce` mode, so does the merge.
  `CODEOWNERS` counts there too.

## `review_lenses`

Extra reviewers that look for one kind of problem. See
[specialist reviewers](../../concepts/merge-gate/#specialist-reviewers).

```yaml
review_lenses:
  by_tier: { high: [security, edge-cases] }
  by_path: { "db/**": [database] }
  custom:  { database: Check that every migration can be rolled back. }
```

Built in: `security`, `edge-cases`, `simplicity`, `tests` and `ux`.

## `llm`

```yaml
llm: { enabled: false }
```

With `enabled: true` and `ANTHROPIC_API_KEY` (or `MASNA_ANTHROPIC_API_KEY`) set, a model reads the diff
and may **raise** the risk, never lower it. `model` picks which one.

## `proof.screenshots`

Turns on the [visual check](../../concepts/how-a-task-runs/#visual-check).

| Key | Default | What it is |
|---|---|---|
| `ui_paths` | required | Files whose change means the screen may have changed. |
| `start_command` | required | Starts your app. |
| `port` | required | The port it listens on. |
| `ready_path` | `/` | The page to wait for. |
| `image` | the Playwright image | The container to run it in. |
| `timeout_seconds` | 300 | Time for both versions together. |
