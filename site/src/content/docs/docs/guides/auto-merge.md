---
title: Auto-merge
description: "Let a risk tier earn it."
---

## Enforce: letting it merge

<img class="only-dark" src="../../../media/figures/earned-auto-merge-dark.svg" alt="How a tier earns auto-merge: you merge, the tier graduates, you switch it on, Masna merges and watches main; a merge that breaks main is reverted and the count starts again" />
<img class="only-light" src="../../../media/figures/earned-auto-merge-light.svg" alt="How a tier earns auto-merge: you merge, the tier graduates, you switch it on, Masna merges and watches main; a merge that breaks main is reverted and the count starts again" />

`masna report` shows each tier's record. A tier **graduates** after at least 30 settled PRs with no
reverts and at most 1.5% objections. Then:

```bash
masna project set web --mode enforce --ci-check test --ci-check lint
masna enforce web                # each tier: graduated?, auto or person
masna enforce web --auto low     # let the low tier merge on its own (--force before it graduates; recorded)
```

- The `masna/gate` check fails when CI fails, waits while it runs, and passes when the tier
  is on and the verdict is "would auto-merge", or when the right people approved.
- **Two styles:** `gate` (branch rules require the check and Masna merges) or `reviews` (GitHub's
  required reviews stay and Masna turns on auto-merge).
- **Drop-back:** the first revert of a PR Masna merged alone, or a change request after it, sends that
  tier back to needing a person and restarts its count.
- **Post-merge watch:** a merge that breaks main is reverted; see [below](#post-merge-watch).
- It never merges a commit it did not judge: every merge names the head SHA that was checked.

## Post-merge watch

A PR can pass every check and still break the default branch. For every PR Masna judged in a project
that enforces, it watches the CI you listed (`ci_checks`) on the merge commit for `revert_watch_hours`
(24 by default).

- A check counts against the PR only if it passed just before the merge and fails on the merge commit.
- A failed GitHub Actions job is re-run once; a pass on the re-run is logged as flaky.
- If the default branch has been fixed since, Masna does nothing.
- Otherwise the tier that merged the PR goes back to needing a person, and Masna opens a revert PR.
  Under `revert: auto` it merges the revert itself once its CI passes; `revert: ask` leaves it to you,
  and `revert: off` turns the watch off.

`masna reverts [<project>]` lists recent watches; the dashboard shows them on each PR page.

## Deleting branches after merge

With `delete_branch: on` (Settings, Gate and auto-merge, or `masna project set <id> --delete-branch on`),
Masna deletes a PR's branch once GitHub reports the PR merged, however it merged: by Masna, through
the merge queue, by GitHub auto-merge, or by you on GitHub. It works in every mode and only on PRs
Masna works on (yours and its own). The kill switch stops it.

- **Per PR:** the PR page says what will happen to its branch. "Keep it" (setting on) or "Delete it
  after merge" (setting off) overrides the project for that PR only, until it merges.
- **Always kept:** a branch in a fork, a protected branch (classic protection or a ruleset that blocks
  deletion), the default branch, a branch another open PR uses as its head, and a branch with commits
  pushed after the merge. The PR page says why.
- **Stacked PRs:** open PRs based on the branch are moved onto the merged PR's base first, as GitHub
  does when it deletes a branch itself.
- **After the merge:** a kept branch, or one from a closed PR, gets a "Delete branch" button with the
  same checks. A branch Masna deleted gets "Restore", which puts it back at the PR's last commit, as
  GitHub's own Restore branch button does.
- GitHub's own "Automatically delete head branches" repository setting deletes every merged branch and
  cannot skip one PR. Leave it off to let Masna decide per PR; the settings page warns when it is on.

Every deletion, and every branch kept on purpose, is a `branch.*` event on the ledger.
