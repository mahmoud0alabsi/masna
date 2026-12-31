---
title: GitHub Projects boards
description: "Take tasks from a board."
---

Instead of Linear, a project can take its tasks from a GitHub Projects board:

```bash
masna env set MASNA_BOARD_TOKEN
masna project set web --board https://github.com/users/you/projects/1
```

The token is a **classic** personal access token with only the `project` scope. A board on a personal
account is out of reach of GitHub Apps and of fine-grained tokens, so this one job uses your own
token: card moves show under your name, while branches, pull requests and checks stay with the App.

Add these columns to the board's Status field: **Ready for Masna**, **Plan review**, **Approved**,
**In Progress**, **In Review**, **Done** and, to stop tasks from the board, **Canceled**.
`masna doctor` names any that are missing.

- Move a card to **Ready for Masna** and it becomes a task. Tasks you write on the dashboard become
  draft cards.
- Read the plan in Masna, then approve it there or move the card to **Approved**. GitHub does not say
  reliably who moved a card, so a move counts as yours: anyone who can edit the board can approve.
- The card follows the task. Move it to **Canceled** or archive it to stop the task. Cancelling in
  Masna can leave the card in its current column (`masna task cancel <task> --keep-status`).
- A finished task is not restarted by moving its card. To have Masna start a new task when a card
  goes from **Done** or **Canceled** back to **Ready for Masna**, run
  `masna project set web --board-restart on` or turn it on in the project's settings.
- A draft card shows the task's status and pull request at the end of its text.
- Issue cards work too, for issues of the project's own repository. In a private repository a token
  with only `project` cannot read them: use draft cards there. A plan for an issue somebody else wrote
  always waits for you.
- Masna looks at the board every 15 seconds, and when you come back to the dashboard. **Sync now**,
  in the bar above the page, looks at once. When your token's hourly request limit on GitHub runs low,
  Masna looks every minute, and when it is nearly used up it waits for the limit to reset (it asks
  again after 15 minutes at most).
- A board holds the tasks of one project. There is no `/approve` comment on boards yet.
