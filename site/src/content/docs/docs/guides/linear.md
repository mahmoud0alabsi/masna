---
title: Linear
description: "Take tasks from Linear issues."
---

```bash
masna project set web --linear-team ENG --linear-key-env LINEAR_API_KEY [--linear-project NAME]
```

Issues labelled `masna` (`--linear-label` changes it) become tasks, dashboard tasks become issues, the plan is posted as a
comment, and the issue's status follows the task. The team needs the statuses Todo, Plan review,
Approved, In Progress, In Review, Done and Canceled; `masna doctor` names any that are missing.

:::note
New after version 0.5.1.
:::

Masna works only on your issues, meaning those of whoever owns the API key, so other people can run
their own Masna on the same team:

- A labelled issue becomes a task when it is assigned to you. One you opened that nobody is assigned
  to counts too, and Masna assigns it to you. Others are left alone; the Tasks page lists them.
- A dashboard task's issue is assigned to you.
- `/approve`, `/revise` and a move to Approved count from you, or from an approver your policy names
  for the files the plan touches.
- Giving an issue to someone else stops its task. Assigning it back does not restart it.
- A finished task is not restarted when its issue is reopened. To have Masna start a new task
  then, turn that on in the project's settings (`--linear-restart on`).
- A plan for an issue someone else opened always waits for approval, whatever the Plan settings say, and
  once the build starts, later edits to that issue do not change what is built.

Tasks already running when you update carry on. To take every labelled issue whoever it belongs to,
use `--linear-issues all`, or "Whose issues" in the project's settings.
