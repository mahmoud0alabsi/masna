---
title: Your rules and memory
description: "The rules agents follow, and what they learn."
---

## Your rules: MASNA.md

A file called `MASNA.md` at the root of your repo holds the rules agents must follow there: where
things go, conventions, what must have a test, what is never allowed and what should block a pull
request. Keep it short. Only the first 12,000 characters are given to agents.

- Masna puts it in front of every agent prompt, whichever agent runs, and reads it from the default
  branch, so a task cannot loosen the rules it is judged by. Specialist reviewers see it but keep to
  their own subject.
- The reviewer reports a broken rule as a finding that starts with `MASNA.md:`. It blocks the pull
  request like any other P4 finding. With agent review turned off, nothing checks the rules.
- A change to the file always needs you, like `CLAUDE.md` and `AGENTS.md`.
- No file yet? **Draft it** on the project's Workflow page creates a task that writes one. You
  approve its plan and then review its pull request.
- If GitHub cannot be asked for the file, the step is retried instead of running without the rules.

## Shared memory

`.masna/memory.md` in your repo holds short notes that earlier tasks learned, such as "run the seed
script before the API tests". Agents get the lines under `## Everywhere` and those under a heading that
matches the files at hand. They are hints: unlike `MASNA.md`, nothing is judged against them.

- After a task's pull request merges, Masna looks at what happened on the way: your plan notes,
  comments on the PR, review findings that blocked, CI failures it fixed. If there was nothing, nothing
  runs. Otherwise a short run on a small model (Haiku with Claude Code) proposes notes.
- They arrive in one pull request from the branch `masna/memory`. **Merging it is the approval**: agents
  read only the file on the default branch. Edit or delete lines in it, or close it. Once you edit that
  branch, Masna leaves it alone until you merge or close it.
- Only Masna writes the file. A task's agent that changes it has the change undone before the commit.
- You can edit the file yourself at any time. A line you delete is not proposed again.
- Masna keeps up to 40 notes; a new one past that has to replace a weaker one.
- Turn it off with `memory: off` in the project's workflow.
