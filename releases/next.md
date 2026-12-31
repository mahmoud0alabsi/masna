---
title: Several tasks at once
---

## New
- A welcome screen and a tour of an example project when you first open Masna.
- A project can build several tasks at once. It stays at one until you change it.
- Choose a project's base branch.
- Answer a plan's open questions on the plan.
- Turn ticked findings into a follow-up task.
- Pause and resume a task from the command line.
- Masna runs a reviewer's tests, with the database and cache they need. You set how many.
- Choose a model for the specialist reviewers.
- Linear sub-issues, and comments that say Masna wrote them.
- A "What's new" card after an update, and a changelog on the website.

## Improved
- A task that changes the same files as another waits until that one merges.
- Clearer review results on the task page, with specialists on the timeline and a risk level on each changed file.
- Reviewers also check that a change follows the rules the code already has.
- A low-risk plan with open questions now waits for you.
- Go back to the plan before there is a pull request.
- Reopened issues and GitHub board cards can restart finished tasks.
- A project can install its dependencies before planning.

## Fixed
- A running Masna no longer overwrites your changes to `masna.yml`.
- A review that cites a large new file now counts as verified.
