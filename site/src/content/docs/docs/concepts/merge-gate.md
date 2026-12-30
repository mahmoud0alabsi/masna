---
title: The merge gate
description: "Plain rules from your repo decide what needs you."
---

## The gate and the policy file

<img class="only-dark" src="../../../media/figures/merge-gate-dark.svg" alt="How the gate judges a pull request: rules, size, tripwires and an optional AI check set the risk tier; then drafts, tripwire hits, tiers kept for a person and CI that is not green stop it, and the rest can merge on its own" />
<img class="only-light" src="../../../media/figures/merge-gate-light.svg" alt="How the gate judges a pull request: rules, size, tripwires and an optional AI check set the risk tier; then drafts, tripwire hits, tiers kept for a person and CI that is not green stop it, and the rest can merge on its own" />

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
[examples/policy.yml](https://github.com/mahmoud0alabsi/masna/blob/main/examples/policy.yml), and check a file with `masna policy check <file>`. Every key
is in the [policy.yml reference](../../reference/policy-yml/).

### Modes per project

- **`observe`** (the default): judge and record only. Nothing is written to GitHub by the gate.
- **`advisory`**: also posts the verdict on the PR, as one comment or a neutral check run. Never blocks.
- **`enforce`**: posts a required check, `masna/gate`, and merges what passes it.

The mode only governs what the gate does. The task pipeline (pushing branches, opening PRs) is
switched on separately with `--pipeline on`.

## Specialist reviewers

The policy can also ask for more eyes on the changes that need them. A specialist is the same
read-only reviewer, told to look for one kind of problem. It reads a task's change once, not again after
each fix, unless the workflow sets `specialists_every_round`:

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
off. They run on the Review step's model and effort unless you pick a model for specialists
([models per step](/docs/guides/agents/#models-per-step)). Like the rest of the policy, the block is read from the default branch, so a change cannot
switch off its own reviewers.

A project's workflow can add more on top, from the dashboard (Workflow → Edit workflow → Specialist
reviewers) or in `masna.yml`. It can only add: what the policy asks for still runs, and a policy
specialist keeps the policy's description if the workflow reuses its name. See
[workflows](../../concepts/workflows/#specialist-reviewers).
