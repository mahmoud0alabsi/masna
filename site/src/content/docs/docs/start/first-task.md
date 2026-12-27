---
title: Your first task
description: "From an installed Masna to your first merged pull request."
---

This takes you through one small task, start to finish. Pick something you could check in a few
minutes, such as a wording fix or a small bug with a clear answer.

## Before you start

- [Masna is installed](../../start/install/) and `masna doctor` (or the **Get started** page) says
  **Ready**.
- Your repo has a `.masna/policy.yml` on its default branch with an `install_command` and a
  `test_command`. **Get started** opens a pull request that adds it: merge that pull request first.
- The default branch is protected, so that it only takes pull requests. Without this a task stops
  before it opens one. [Projects](../../guides/projects/#projects) says what to do when you cannot
  protect it.

## 1. Write the task

Press **New task** (or the `N` key). Say what should change in one line, then use **Details** for what
it is for, what done looks like and anything to avoid. Leave **Plan** and **Test first** as the
project's workflow says, and press **Create task**.

From a terminal:

```bash
masna task new web "Show an empty state on the reports page" --body "When there are no reports, say so and link to New report."
```

## 2. Read the plan

An agent reads the repository and writes a plan. Nothing in your code changes yet. When the plan is
ready, the task appears in your **Inbox**.

Read the steps and the files it names. This is the cheapest moment to change direction:

- **Approve the plan** starts the build.
- **Ask for changes** takes your notes and writes a new plan.

## 3. Let it build

The agent builds in its own container, Masna runs your install and test commands, and a second agent
reviews the change. Findings that block are fixed and reviewed again. The task's page shows the step
it is on, and **Watch** shows what the running agent is doing.

You can close the window. The work goes on as long as Masna runs.

## 4. Review and merge

When the pull request is open, the task comes back to your **Inbox**. On the **Review** tab:

1. Read why it needs you.
2. Read the lines listed under **What to read**.
3. Look at **Proof** for the test result and the plan checklist.

A new project starts in `observe` mode, where Masna judges but never merges, so merge the pull request
on GitHub. To have something fixed first, use **Ask agent to fix** on a finding, or **Send back with a
note**.

## If it stops

A task that cannot go on is marked **Stuck** and says why. Fix the cause and press **Retry**, or see
[Troubleshooting](../../help/troubleshooting/).

## Next

- [Pick a workflow](../../concepts/workflows/): faster, or more careful.
- [Write your rules](../../guides/rules/) in `MASNA.md`.
- [Let low-risk changes merge on their own](../../guides/auto-merge/), once there is a record.
