---
title: Workflows
description: "Presets, every setting, the Plan stage and tests first."
---

Each project runs a **workflow**: a preset plus any settings you change on top. Pick it on the
project's Workflow page or with `masna project set <id> --workflow careful --fix-rounds 4`.

<img class="only-dark" src="../../../media/figures/workflow-presets-dark.svg" alt="Which steps each preset runs. Standard: plan, approval, build, one review, 2 fix rounds, PR, 2 CI fix rounds. Careful: every step, with 3 rounds. Fast: approval only when a plan is not low risk, 1 round. Review only: two reviewers on the PRs you open" />
<img class="only-light" src="../../../media/figures/workflow-presets-light.svg" alt="Which steps each preset runs. Standard: plan, approval, build, one review, 2 fix rounds, PR, 2 CI fix rounds. Careful: every step, with 3 rounds. Fast: approval only when a plan is not low risk, 1 round. Review only: two reviewers on the PRs you open" />

| Preset | Plan approval | Test first | Review | Fix rounds | Blocks at | Visual check | Local CI | Fix PR comments | CI fix rounds |
|---|---|---|---|---|---|---|---|---|---|
| **Standard** (default) | always | off | one reviewer | 2 | P4 | yes | no | no | 2 |
| **Careful** | always | separate | reviewer + challenger | 3 | P4 | yes | yes | yes | 3 |
| **Fast** | low-risk plans start on their own | off | one reviewer | 1 | P5 | no | no | no | 1 |
| **Review only** | no tasks are built: Masna reviews the PRs you open (reviewer + challenger) | | | | | | | | |

The settings, as written in `masna.yml` under a project's `workflow:`:

| Setting | Values | What it does |
|---|---|---|
| `build_tasks` | on/off | Run the task path at all (off in Review only). |
| `plan` | `write` (default), `task`, `off` | Whether an agent writes a plan, your task is the plan, or there is none: see [Plan](#plan). |
| `plan_approval` | `always`, `skip-low-risk` | With `plan: write`, whether low-risk plans wait for you. |
| `test_first` | `off`, `same-agent`, `separate`, `hidden` | Whether tests are written before the code, and by whom: see [Test first](#test-first). |
| `test_approval` | on/off | Wait for you to read the tests before the build. Needs `separate` or `hidden`. |
| `guard_tests` | on/off (on by default) | Block a change that deletes, skips or weakens a test that was already there, unless the plan lists it (a file is deleted only when the plan lists it for deletion). |
| `review` | `off`, `single`, `debate` | One reviewer, or a reviewer and a challenger. |
| `challenger` | `claude-code`, `codex`, `opencode`, empty | Empty means Codex when Claude Code reviews, and Claude Code otherwise. |
| `fix_rounds` | 0 to 5 | Fix rounds after a blocking review. |
| `block_at` | P3, P4, P5 | The lowest severity that blocks. Failing tests are always P5. |
| `screenshots` | on/off | The [visual check](../../concepts/how-a-task-runs/#visual-check): open the changed screens before the review (also needs `proof.screenshots` in the policy). |
| `local_ci` | on/off | Run the repo's GitHub Actions locally with act before review. |
| `memory` | on/off (on by default) | [Shared memory](../../guides/rules/#shared-memory): give agents short notes about the repo and add new ones after a merge. |
| `memory_pr` | on/off (off by default) | New notes come as a pull request to `.masna/memory.md` instead of applying at once with Undo. |
| `fix_pr_comments` | on/off | Fix your comments on Masna's PRs (inline, reviews and the conversation), reply to each with the commit, and resolve fixed threads. |
| `ci_fix_rounds` | 0 to 5 | Rounds of fixing failing CI (and conflicts) on Masna's PRs. |
| `fix_own_pr_ci` | on/off | Also fix failing CI on PRs you open, pushing to your branch. |
| `review_own_prs` | on/off | Review the PRs you open, too. |
| `max_review_lines` | number or none | Bigger changes skip agent review and open as a draft for you. |
| `review_tests` | 0 to 10 (default 3) | Tests Masna runs for the reviewers in one review round, shared by all of them. Each runs your whole `test_command`. 0 is off. |
| `max_task_cost` | USD, or empty for no limit (10 by default) | A task that has cost this much starts no new agent until you resume it. |
| `specialists_every_round` | on/off (off by default) | Run the specialists again after every fix. Off, each reads the change once and the main reviewer checks their findings after a fix. |
| `web_access` | `trusted` (default), `any` | Which pages the planner and reviewers may open. `trusted`: package registries, official documentation, official GitHub organisations' releases and files, Docker official images, and `web_sites`. `any`: every page. |
| `web_sites` | list of sites | Added to the trusted ones: `docs.example.com`, or `*.example.com` for its subdomains. |
| `specialists` | see below | [Specialist reviewers](#specialist-reviewers) added by risk tier. |

Each task keeps the workflow it started with, and a project's workflow cannot change while any task is
still on its way to a PR. Some things no workflow changes: every PR goes through the gate, only what
passes merges, high-risk paths and paths with approvers need a person, and merges are watched.

## Plan

:::note
New after version 0.5.1.
:::

`plan` decides what happens before the build.

| Value | What happens |
|---|---|
| `write` | An agent reads the task and the repo and writes a plan, keeping any design or details your task gives. You approve it. |
| `task` | Your task is the plan, for tasks that are already a full spec. It is built as written. A quick read-only run lists its files, steps and tests for the later checks. It does not wait for you, unless an approver rule covers those files, the task and the code disagree, or it is a GitHub or Linear issue someone else wrote. |
| `off` | Straight to the build, with no agent run before it. Best for tiny changes. A GitHub or Linear issue someone else wrote still waits for you. |

With `off` there is no list of files or steps, so the reviewer has no step checklist, nothing is
flagged as outside the plan, and overlapping tasks are not warned about. Paths with approvers still
need them before the pull request merges, and Masna notes on the pull request that they were not
signed off before the build. `guard_tests` still blocks changes to existing tests, since no plan can
allow them: turn it off for a task that has to change one.

Set it for the whole project here (`--plan task`), or for one task: "Plan" in New task, or
`masna task new <project> "..." --plan task`.

## Test first

`test_first` decides who writes a change's tests, and whether the agent writing the code can touch
them.

| Value | What happens |
|---|---|
| `off` | Tests are written along with the code, or not at all. |
| `same-agent` | The builder is told to write failing tests first. Nothing enforces it. |
| `separate` | Before the build, another agent writes the tests from your request and the approved plan, if there is one. They must fail on the old code, and are then locked. |
| `hidden` | As `separate`, and some tests are kept out of the builder's copy and run only on the result. They join the pull request at the end. |

A locked test is mounted read-only in the agents' containers, put back if anything changes it, and
checked again before the pull request. A builder that believes a test is wrong says so instead, and
the task waits for you: approve to keep the test, or ask for other tests. You do the same when the new
tests already pass on the old code. With the `debate` review, the challenger also checks the tests
before they are locked. If it finds problems the writer rewrites once, the challenger reads the
rewrite, and anything still open is shown on the task and in the pull request.

Set it for the whole project here, or for one task: "Test first" in New task, or
`masna task new <project> "..." --test-first hidden`. Read a task's tests on its page or with
`masna task tests <task>`, then `masna task tests-approve <task>` or
`masna task tests-revise <task> "what to change"`.

It costs one more agent run and extra test runs per task, and needs `test_command` in the policy.
These are tests your `test_command` runs (unit and integration tests). End-to-end tests that need the
app running in a browser are not covered yet.

## Specialist reviewers

Extra reviewers that each look for one kind of problem, chosen by the change's risk tier. Pick them on
the Workflow page, or in `masna.yml`:

```yaml
workflow:
  preset: standard
  specialists:
    high: [edge-cases, payments]
    medium: [tests]
    custom:                       # your own, up to 10
      payments: Money rounding, double charges and retries of a payment call.
```

Built in: `security`, `edge-cases`, `simplicity`, `tests` and `ux`. These add to
[what the repo policy asks for](#specialist-reviewers), which the dashboard shows as
locked. Path rules are set in the policy file only. With review off, no specialist runs.

Each specialist reads a task's change once. After a fix only the main reviewer runs (and the
challenger, with two reviewers): it gets every finding of earlier rounds and says which are fixed.
Set `specialists_every_round: on` to run the specialists again each time.
