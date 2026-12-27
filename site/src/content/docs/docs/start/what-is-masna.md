---
title: What is Masna
description: "A software factory on your own machine: from a written request to a reviewed pull request."
---

**Masna** (مصنع, Arabic for "factory") is a software factory that runs on your own machine. It turns a
written request into a reviewed pull request. It plans the change, waits for you to
approve the plan, builds it with Claude Code, Codex or OpenCode in a Docker sandbox, runs your tests and your
CI, has agents review the result, fixes what they find, and opens a PR. After that it keeps going:
it fixes failing CI, answers review comments, resolves merge conflicts, and, once the record shows a
risk tier is safe, merges low-risk work on its own and watches main after every merge.

It is built for **one developer first**. It runs on your laptop, keeps its database in a single
file, serves its dashboard on `localhost`, and acts on GitHub as its own bot, never as you.



> **Agents propose, deterministic code decides.** The merge rules live in your repo, are read from
> the default branch only, and can only be loosened by a reviewed change. An AI can raise a PR's risk,
> never lower it.
## What it does

| | |
|---|---|
| **Tasks to PRs** | Write a task on the dashboard, the CLI, in Linear or on a GitHub Projects board. Masna plans it, you approve the plan, agents build, test and review it, and it opens a PR with a proof of work. |
| **Merge gate** | Every PR (yours and its own) is judged against a policy in your repo: risk tier per path, size limits, tripwires, CI. The verdict is recorded in a tamper-evident ledger. |
| **Keeps PRs moving** | Failing CI gets fix rounds, review comments on its PRs get fixed, and merge conflicts with main get resolved, each with a cap before it hands the PR back to you. |
| **Earned auto-merge** | Starts in observe mode. When a tier has enough clean history, you switch it on and Masna merges that tier itself. High risk always needs you. |
| **Watches main** | After a merge it watches CI on the default branch and opens (or merges) a revert if the merge broke it. |
| **Tests first** | An agent can write the tests before the code, and Masna locks them so the builder cannot weaken them. |
| **Learns your repo** | Agents follow the rules in your repo's `MASNA.md`, and Masna keeps notes from finished tasks for the next ones. |
| **Cuts your review** | An Inbox of only what waits for you. Each task says why it needs you, which lines to read and which are proven by tests, and lets you send findings back to be fixed. |
| **Shows its work** | Every step, agent run, verdict and dollar spent, a watchable agent run, and Insights on what merged without you and how long your reviews take. |

## Next

- [Install Masna](../../start/install/)
- [Your first task](../../start/first-task/)
- [How a task runs](../../concepts/how-a-task-runs/)
