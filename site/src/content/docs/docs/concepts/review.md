---
title: Reviewing from the Inbox
description: "What waits for you, and what to read."
---

## Day to day

- **Start it:** `masna serve` (from a clone, `npm run masna -- serve`). The dashboard is at
  http://127.0.0.1:4600. Without webhooks it polls GitHub every 60 seconds (`--poll` changes it).
- **New task:** **New task** in the sidebar (or the `N` key), or `masna task new web "Add a dark mode toggle" --body "..."`.
- **Task numbers:** each project counts its tasks from 1. On the command line a task is its number
  (`7`), or `web#7` when more than one project has that number. A database from before this is numbered once
  when Masna first opens it, and a copy is kept beside it as `ledger.db.before-task-numbers`.
- **Approve or revise a plan:** the task's page, `masna task approve <task>`, or
  `masna task revise <task> "use the existing theme hook"`.
- **Check the tests** (when you asked to approve them): the task's page, `masna task tests <task>`, then
  `masna task tests-approve <task>` or `masna task tests-revise <task> "also cover an empty list"`. See
  [Test first](../../concepts/workflows/#test-first).
- **Follow it:** the task's page shows its steps as a map of who acts (you, agents, Masna), and the
  Timeline tab every agent run with its cost and time. The pill in the header says what Masna is doing
  now and opens the list of what is running and waiting.
- **Review it:** a task that waits for you is in the **Inbox**. Its Review tab says why it needs you
  and how the gate decided, then **What to read**: the changed lines sorted into those to read, those
  covered by tests that failed before the change, and mechanical ones. **Changes** is the diff, with the files of each of those groups as a folder tree and a count of the findings still open on each,
  **Proof** the evidence, and **Plan and request** the plan with the plans it replaced.
- **Send a pull request back:** while a task's PR waits for you, its page has **Ask agent to fix** on
  each finding and **Send back with a note** beside Approve and merge. Tick **Fix with others** on
  several findings to send them together. Each of these starts one fix round on
  the same branch and PR: the fix agent works on what you picked or wrote, the change is tested and
  reviewed again, and the PR comes back to you. That round is yours; the workflow's own fix rounds
  start again after it. **Not a problem** sets a finding aside (and **Bring back** undoes it): it is
  recorded in the ledger, and it is not sent to the fix agent, does not block, and the reviewers are
  told not to raise it again. When you set aside the last blocking finding of a Stuck task, its PR is
  marked ready with no agent run (if the code changed since the last review, it is reviewed first). Only on PRs Masna opened, and only by the person who may approve the task's plan.
- **When it is Stuck:** fix it yourself on the PR (green CI reopens the task), press **Allow N more
  rounds** (Retry, when the rounds ran out) for as many rounds again, or **Give the agents a hint**:
  your words go to the agent that picks the task up, and the task is retried for one fix round unless
  you choose more. **Ask agent to fix** on a finding, or on several with **Fix with others**, runs one
  round on just those. **Accept and finish** readies the pull request as it is, with no agent run, and
  lists what is still open on it; if anything blocking is open, Masna does not merge it for you.
  `masna task pause <task>` holds a task and `masna task resume <task>` carries it on.
  `masna task cancel <task>` stops the task.
- **Your own PRs:** with `review_own_prs` (the Review only workflow) Masna reviews the PRs you open and
  keeps one comment with its findings, without pushing to your branch. With `fix_own_pr_ci` it fixes
  failing CI on them.
- **Check a branch before you open a PR:** `masna check ../my-repo feature/x --base main` (nothing is recorded).
- **Stop everything:** the kill switch on the dashboard, `masna kill on`, or `MASNA_KILL_SWITCH=1`.

Limits that keep it in check: one task building per project at a time (raise it with `tasks_at_once`), a 20-minute timeout per agent
run (`--agent-timeout`), two tries per step, and the fix-round caps of the workflow. Worker slots
default to 4 quick jobs and 1 agent at once, each agent container with 2 CPUs and 4 GB; change them under
**Settings > Queue and limits** (for all projects) or in `masna.yml` (`workers: { jobs, agents, container_cpus, container_memory_gb }`).

## The dashboard

`masna serve` serves the dashboard at `/` (a Next.js app in `dashboard/`, exported to static files).
The sidebar has the project switcher at the top, **New task**, and then the pages. Pick **All projects**
in the switcher for the pages that cover every project.

- **Get started:** what is left before a task can run, with a button for each step. It is the first
  item in the sidebar until setup is done.
- **Inbox:** what waits for you (a plan to approve, a PR to review, a stuck task), what agents are
  working on, and what was done this week. Tasks cancelled this week are in a folded group under them. For all projects it also lists the projects, with what
  each one needs.
- **Tasks:** every task in a list beside the open task: its steps, and the Review, Changes, Proof,
  Timeline and Plan and request tabs. An agent run can be watched while it works and replayed after.
- **Workflow:** the project's steps as a graph in three views (Short, Detailed, All steps) that you
  can drag and zoom, the preset and its settings, with an editor.
- **Rules:** the merge policy in plain words, and `MASNA.md`, read from the default branch. Change
  the policy in a form or in the file itself, and `MASNA.md` as text. Masna checks the policy as you
  edit, shows what changed, and saves it as a pull request that you merge on GitHub. (New after version 0.5.1.)
- **Insights:** pull requests judged and merged without you, what the agents cost by step and by
  model, how long your reviews take, and the hash-chained history. For one project, or for all.
- **Settings:** a project's settings, and under All projects Masna's own: this computer, sign-in and
  keys, GitHub, queue and limits, projects, and the switch that stops auto-merging.
- **Pull requests:** every PR the gate judged, with or without a task. Open it from ⌘K.
- **⌘K** (Ctrl+K): jump to any page, PR or task, or run an action.
- **Keys:** `N` opens a new task, `J` and `K` move through the list and open each item, `[` or
  Ctrl+B (⌘B) folds the sidebar. None of them fire while you type.
- The pill in the header says what Masna is doing (agents and jobs at work, of how many may run at
  once). The menu on your name, at the bottom of the sidebar, holds the theme: Dark, Light or System.

With `MASNA_DASHBOARD_PASSWORD` set, `/login` asks for it and **Sign out** sits in the menu on your name.
Old links from earlier PR comments and bookmarks redirect to the matching page.

Without a password the dashboard answers only on localhost, and asks for a sign-in: `masna open` prints
a link and opens it in your browser. The link works for an hour and signs that browser in for 30 days.
The desktop app signs in by itself. Actions are CSRF-protected JSON POSTs, and pages run under a strict
CSP.
