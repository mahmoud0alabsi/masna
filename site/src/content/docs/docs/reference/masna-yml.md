---
title: masna.yml
description: "Every setting of Masna itself and its projects."
---

`masna.yml` lives in the [Masna folder](../../reference/secrets/), not in your repo. The dashboard and
the `masna project` commands write it for you. You can also edit it by hand: a running Masna reads the
change within a few seconds. If the file has a mistake, Masna keeps the settings it had and saves nothing
over it until you fix it. Changing `deployment`, the GitHub App or starting enforce mode needs a restart.

It holds **no secrets**: a setting that ends in `_env` is the *name* of an environment variable. Masna
rewrites the file when you change something in the dashboard or CLI, so your own comments in it are lost.

## Example

```yaml
deployment: individual
projects:
  - id: web
    repo: you/web
    mode: observe
    pipeline: on
    agent:
      stack: node
    workflow:
      preset: careful
```

## Top level

| Key | Default | What it is |
|---|---|---|
| `deployment` | `individual` | `individual`, or `team` for [one shared service](../../guides/team/). |
| `projects` | none | A list, one entry per repository. |
| `github_login` | the App's owner | Your GitHub username: whose pull requests are yours. |
| `agent_updates` | `weekly` | `off` stops the weekly rebuild of the agent images. |
| `workers.jobs` | 4 | Quick jobs at once (1 to 32). |
| `workers.agents` | 1 | Agent containers at once (1 to 16), over all projects. One project still builds one task at a time unless its `tasks_at_once` is higher. |
| `workers.container_cpus` | 2 | CPUs per agent container (0.5 to 64). |
| `workers.container_memory_gb` | 4 | Memory per agent container (1 to 256). |
| `prices` | built in | `model: { input, output }` in US dollars per million tokens. |
| `github_app` | written by setup | `app_id`, `slug`, `key_file`, `owner`, `org_owned`, `html_url`. |

## A project

| Key | Default | What it is |
|---|---|---|
| `id` | required | Short name: lowercase letters, digits, `-` and `_`. |
| `repo` | required | `owner/name`. |
| `mode` | `observe` | `observe`, `advisory` or `enforce`: see [modes](../../concepts/merge-gate/#modes-per-project). |
| `pipeline` | off | `on` lets Masna plan, build and open pull requests. |
| `install_before_plan` | `false` | Runs the policy's install command before the plan is written, so the planner can read installed dependencies. |
| `base_branch` | GitHub's default branch | Where tasks start and their pull requests merge. Policy, rules and memory are still read from the default branch. Your CI must run on pull requests into this branch. In enforce mode Masna merges only pull requests into this branch, so one into another branch, a hotfix into the default for example, is left to you. |
| `tasks_at_once` | 1 | How many of the project's tasks may build at once (1 to 16). Above 1, a task that changes a file of an unmerged task waits until that pull request is merged or closed. |
| `prs` | `mine` (`all` for a team) | Whose pull requests Masna works on. |
| `github_login` | top-level value | Your username on this repo, when it differs. |
| `delete_branch` | off | Delete a merged pull request's branch. |
| `allow_unprotected_branch` | off | Let Masna push when the default branch is not protected. |
| `policy_path` | `.masna/policy.yml` | Where the [policy](../../reference/policy-yml/) is in the repo. |
| `local_policy` | none | A policy file on your machine that replaces the repo's, to try rules out. |
| `host`, `api_url` | `github`, `https://api.github.com` | Change `api_url` for GitHub Enterprise Server. |
| `advisory_channel` | `comment` | Where `advisory` posts: `comment` or `check_run`. |
| `token_env`, `write_token_env`, `push_token_env` | `GITHUB_TOKEN`, none, none | Tokens to use when there is no GitHub App. |

## `agent`

| Key | Default | What it is |
|---|---|---|
| `runner`, `reviewer` | `claude-code` | `claude-code`, `codex` or `opencode`. |
| `credential_env`, `reviewer_credential_env` | the agent's usual variable | Which variable each signs in with. |
| `stack` | `node` | `node`, `python`, `go`, `java`, `rust`, `dotnet`, `ruby` or `php`. |
| `base_image` | none | Your own Debian or Ubuntu image with a tag or digest. Not together with `stack`. |
| `timeout_minutes` | 20 | The longest one agent run may take. |

## `workflow`

A preset (`standard`, `careful`, `fast` or `review-only`) plus any setting you change. All settings are
listed under [Workflows](../../concepts/workflows/); models and effort under
[Agents and models](../../guides/agents/#models-per-step).

## `linear` or `board`

A project takes tasks from one of them, not both.

| Key | Default | What it is |
|---|---|---|
| `linear.team` | required | The Linear team key, such as `ENG`. |
| `linear.api_key_env` | `LINEAR_API_KEY` | The variable holding the key. |
| `linear.label` | `masna` | Issues with this label become tasks. |
| `linear.project` | none | Read and create issues in this Linear project only. |
| `linear.issues` | `mine` | `all` takes every labelled issue. |
| `linear.sub_issues` | `false` | The planner also reads the issue's open sub-issues, and they move with it. |
| `linear.restart_reopened` | `false` | Moving a finished task's issue from Done or Canceled back to an open status starts a new task for it. |
| `linear.states` | see below | Your status names. Also in the project's settings, or `--linear-state STATE=STATUS`. |
| `board.url` | required | Such as `https://github.com/users/you/projects/1`. |
| `board.token_env` | `MASNA_BOARD_TOKEN` | The variable holding the token. |
| `board.states` | see below | Your column names. |
| `board.restart_reopened` | `false` | Moving a finished task's card from Done or Canceled back to the pickup column starts a new task for it. |

`states` maps a task's state to your name for it. List only the ones that differ.

| State | Linear | Board |
|---|---|---|
| `new`, `planning` | Todo | Ready for Masna |
| `plan_review`, `test_review` | Plan review | Plan review |
| `approved` | Approved | Approved |
| `building`, `reviewing`, `fixing`, `stuck` | In Progress | In Progress |
| `pr_open` | In Review | In Review |
| `done` | Done | Done |
| `cancelled` | Canceled | Canceled |

## `enforce`

Used when `mode` is `enforce`. See [Auto-merge](../../guides/auto-merge/).

| Key | Default | What it is |
|---|---|---|
| `style` | `gate` | `gate`: Masna merges. `reviews`: GitHub's auto-merge does. |
| `identity` | `app` | `app`, or `token` with `token_env`. |
| `app_id_env`, `app_key_env` | `MASNA_APP_ID`, `MASNA_APP_PRIVATE_KEY` | Override the App in `github_app`. |
| `merge_method` | `squash` | `squash`, `merge` or `rebase`. |
| `ci_checks` | none | CI that must pass, by the name GitHub shows. With none listed, nothing merges without a person's approval. |
| `revert` | `auto` | After a merge breaks main: `auto`, `ask` or `off`. |
| `revert_watch_hours` | 24 | How long a merge is watched. |
