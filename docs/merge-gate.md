# The merge gate

[Back to the README](../README.md)

## The gate and the policy file

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="figures/merge-gate-dark.svg">
  <img src="figures/merge-gate-light.svg" alt="How the gate judges a pull request: rules, size, tripwires and an optional AI check set the risk tier; then drafts, tripwire hits, tiers kept for a person and CI that is not green stop it, and the rest can merge on its own">
</picture>

Every PR Masna works on is judged without an LLM first: facts from the GitHub API, the policy from the
**default branch** (never the PR), rules, size limits and tripwires. An optional AI classifier can
then only **raise** the risk. The verdict (`would_auto_merge`, `needs_human`, `blocked`, `pending`,
`not_ready`) is bound to the head SHA and the policy's hash and written to a hash-chained ledger.

```yaml
# .masna/policy.yml
version: 1
default_tier: high                 # files no rule covers are strict
rules:                             # strictest wins, per file and per PR
  - { name: docs, paths: ["docs/**", "**/*.md"], tier: low }
  - { name: app,  paths: ["src/**"], exclude: ["**/*.test.*"], tier: medium }
tripwires:                         # any hit means a person decides
  - { name: database, paths: ["**/migrations/**"], reason: schema changes }
size_limits:                       # can only escalate
  low: { max_lines: 200, max_files: 10 }
auto_merge: { low: auto, medium: human }   # high is always human
require_checks: true
llm: { enabled: false }
pipeline:
  install_command: npm ci
  test_command: npm test
```

Built-in tripwires always apply: changes to `.masna/**`, the policy file itself wherever the project
keeps it, `CODEOWNERS`, `.github/workflows/**`,
`.github/actions/**`, `AGENTS.md`, `CLAUDE.md`, `.claude/**`, `.cursor/**`, `.codex/**`,
`.opencode/**`, `opencode.json(c)`;
**test-weakening** (`it.skip`, `.only`, `@ts-ignore`, `eslint-disable`, removing more assertions than
you add); and **prompt injection** (text addressed to AI reviewers). Custom content tripwires match
added lines: `content_tripwires: [{ name, added: '<regex>', paths }]`. The policy can also name
approvers for paths (`people:` and `approvals:`) and set up the visual check (`proof.screenshots`). See
[examples/policy.yml](../examples/policy.yml), and check a file with `masna policy check <file>`.

### Modes per project

- **`observe`** (the default): judge and record only. Nothing is written to GitHub by the gate.
- **`advisory`**: also posts the verdict on the PR, as one comment or a neutral check run. Never blocks.
- **`enforce`**: posts a required check, `masna/gate`, and merges what passes it.

The mode only governs what the gate does. The task pipeline (pushing branches, opening PRs) is
switched on separately with `--pipeline on`.

## Specialist reviewers

The policy can also ask for more eyes on the changes that need them. A specialist is the same
read-only reviewer, told to look for one kind of problem:

```yaml
review_lenses:
  by_tier:                          # the change's risk tier, from the rules above
    high: [security, edge-cases]
    medium: [edge-cases]
  by_path:
    "db/**": [database]
  custom:
    database: Check that every migration can be rolled back.
```

Built in: `security`, `edge-cases`, `simplicity`, `tests` and `ux`. A change gets its tier's
specialists and those of every path it touches, after the general reviewer, one at a time, each told
what was already reported. Findings are graded and block like any other, and say who found them. In
the Careful workflow the challenger checks them too. Each specialist is one more review run to pay
for. They run on the pipeline's tasks and on your own PRs when Masna reviews them, not when review is
off. Like the rest of the policy, the block is read from the default branch, so a change cannot
switch off its own reviewers.

A project's workflow can add more on top, from the dashboard (Workflow → Edit workflow → Specialist
reviewers) or in `masna.yml`. It can only add: what the policy asks for still runs, and a policy
specialist keeps the policy's description if the workflow reuses its name. See
[workflows](workflows.md#specialist-reviewers).

## Enforce: letting it merge

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="figures/earned-auto-merge-dark.svg">
  <img src="figures/earned-auto-merge-light.svg" alt="How a tier earns auto-merge: you merge, the tier graduates, you switch it on, Masna merges and watches main; a merge that breaks main is reverted and the count starts again">
</picture>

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
