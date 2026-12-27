# Workflows

[Back to the README](../README.md)

Each project runs a **workflow**: a preset plus any settings you change on top. Pick it on the
project's Workflow page or with `masna project set <id> --workflow careful --fix-rounds 4`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="figures/workflow-presets-dark.svg">
  <img src="figures/workflow-presets-light.svg" alt="Which steps each preset runs. Standard: plan, approval, build, one review, 2 fix rounds, PR, 2 CI fix rounds. Careful: every step, with 3 rounds. Fast: approval only when a plan is not low risk, 1 round. Review only: two reviewers on the PRs you open">
</picture>

| Preset | Plan approval | Test first | Review | Fix rounds | Blocks at | Visual check | Local CI | Fix PR comments | CI fix rounds |
|---|---|---|---|---|---|---|---|---|---|
| **Standard** (default) | always | off | one reviewer | 2 | P4 | yes | no | no | 2 |
| **Careful** | always | separate | reviewer + challenger | 3 | P4 | yes | yes | yes | 3 |
| **Fast** | low-risk plans start on their own | off | one reviewer | 1 | P5 | no | no | no | 1 |
| **Review only** | no tasks are built: Masna reviews the PRs you open (reviewer + challenger) | | | | | | | | |

The settings, as written in `masna.yml` under a project's `workflow:`:

| Setting | Values | What it does |
|---|---|---|
| `build_tasks` | on/off | Run the task path at all (off in Review only). |
| `plan` | `write` (default), `task`, `off` | Whether an agent writes a plan, your task is the plan, or there is none: see [Plan](#plan). |
| `plan_approval` | `always`, `skip-low-risk` | With `plan: write`, whether low-risk plans wait for you. |
| `test_first` | `off`, `same-agent`, `separate`, `hidden` | Whether tests are written before the code, and by whom: see [Test first](#test-first). |
| `test_approval` | on/off | Wait for you to read the tests before the build. Needs `separate` or `hidden`. |
| `guard_tests` | on/off (on by default) | Block a change that deletes, skips or weakens a test that was already there, unless the plan lists it. |
| `review` | `off`, `single`, `debate` | One reviewer, or a reviewer and a challenger. |
| `challenger` | `claude-code`, `codex`, `opencode`, empty | Empty means Codex when Claude Code reviews, and Claude Code otherwise. |
| `fix_rounds` | 0 to 5 | Fix rounds after a blocking review. |
| `block_at` | P3, P4, P5 | The lowest severity that blocks. Failing tests are always P5. |
| `screenshots` | on/off | The [visual check](how-it-works.md#visual-check): open the changed screens before the review (also needs `proof.screenshots` in the policy). |
| `local_ci` | on/off | Run the repo's GitHub Actions locally with act before review. |
| `memory` | on/off (on by default) | [Shared memory](how-it-works.md#shared-memory): give agents the notes in `.masna/memory.md` and propose new ones after a merge. |
| `fix_pr_comments` | on/off | Fix your comments on Masna's PRs (inline, reviews and the conversation), reply to each with the commit, and resolve fixed threads. |
| `ci_fix_rounds` | 0 to 5 | Rounds of fixing failing CI (and conflicts) on Masna's PRs. |
| `fix_own_pr_ci` | on/off | Also fix failing CI on PRs you open, pushing to your branch. |
| `review_own_prs` | on/off | Review the PRs you open, too. |
| `max_review_lines` | number or none | Bigger changes skip agent review and open as a draft for you. |
| `specialists` | see below | [Specialist reviewers](#specialist-reviewers) added by risk tier. |

Each task keeps the workflow it started with, and a project's workflow cannot change while any task is
still on its way to a PR. Some things no workflow changes: every PR goes through the gate, only what
passes merges, high-risk paths and paths with approvers need a person, and merges are watched.

## Plan

`plan` decides what happens before the build.

| Value | What happens |
|---|---|
| `write` | An agent reads the task and the repo and writes a plan, keeping any design or details your task gives. You approve it. |
| `task` | Your task is the plan, for tasks that are already a full spec. It is built as written. A quick read-only run lists its files, steps and tests for the later checks. It does not wait for you, unless an approver rule covers those files, the task and the code disagree, or it is a GitHub or Linear issue someone else wrote. |
| `off` | Straight to the build, with no agent run before it. Best for tiny changes. A GitHub or Linear issue someone else wrote still waits for you. |

With `off` there is no list of files or steps, so the reviewer has no step checklist, nothing is
flagged as outside the plan, and overlapping tasks are not warned about. Paths with approvers still
need them before the pull request merges, and Masna notes on the pull request that they were not
signed off before the build. `guard_tests` still blocks changes to existing tests, since no plan can
allow them: turn it off for a task that has to change one.

Set it for the whole project here (`--plan task`), or for one task: "Plan" in New task, or
`masna task new <project> "..." --plan task`.

## Test first

`test_first` decides who writes a change's tests, and whether the agent writing the code can touch
them.

| Value | What happens |
|---|---|
| `off` | Tests are written along with the code, or not at all. |
| `same-agent` | The builder is told to write failing tests first. Nothing enforces it. |
| `separate` | Before the build, another agent writes the tests from your request and the approved plan, if there is one. They must fail on the old code, and are then locked. |
| `hidden` | As `separate`, and some tests are kept out of the builder's copy and run only on the result. They join the pull request at the end. |

A locked test is mounted read-only in the agents' containers, put back if anything changes it, and
checked again before the pull request. A builder that believes a test is wrong says so instead, and
the task waits for you: approve to keep the test, or ask for other tests. You do the same when the new
tests already pass on the old code. With the `debate` review, the challenger also checks the tests
before they are locked. If it finds problems the writer rewrites once, the challenger reads the
rewrite, and anything still open is shown on the task and in the pull request.

Set it for the whole project here, or for one task: "Test first" in New task, or
`masna task new <project> "..." --test-first hidden`. Read a task's tests on its page or with
`masna task tests <id>`, then `masna task tests-approve <id>` or
`masna task tests-revise <id> "what to change"`.

It costs one more agent run and extra test runs per task, and needs `test_command` in the policy.
These are tests your `test_command` runs (unit and integration tests). End-to-end tests that need the
app running in a browser are not covered yet.

## Models per step

Every agent step can run on its own provider (Claude Code, Codex or OpenCode) and model. Set them on the
Workflow page (Edit workflow, Models), where you pick the provider and then the model, in `masna.yml`,
or with `masna project set <id> --model plan=claude-opus-5-5 --model ci_fix=preset`:

```yaml
workflow:
  preset: careful
  models:
    default: claude-sonnet-5-5   # every step left unset
    plan: claude-opus-5-5
    review: claude-opus-5-5
    ci_fix: claude-haiku-5-5
    challenge: gpt-5-codex       # the challenger runs on Codex here
```

The steps are `plan`, `tests` (the test writer), `build`, `review`, `challenge`, `fix`, `pr_comments`, `ci_fix` and `conflict`.
The model picks the agent: names with a `/` (`provider/model`) run on OpenCode, names starting with
`claude-` and Claude Code's aliases (`opus`, `sonnet`, `haiku`) on Claude Code, and anything else on
Codex. An agent's name (`claude-code`, `codex`, `opencode`) picks it with its own default model. Steps
left unset follow `default`, except a `reviewer` that `masna.yml` names apart from the builder, and the
challenger, which stays a different agent from the reviewer. With neither, the project's `agent:`
settings decide. Each run records the model it used, and Insights shows cost by step and by model.

The models offered for Claude Code and Codex come from the tools in the project's agent image, which are
asked when the image or the sign-in changes, and once a day: which models they have, and which model and
effort they run when you pick none. The Workflow page shows those defaults by name. They are asked signed in
as a run would be, in an empty folder, and no model is called; a repository's own tool settings can still
change what a run uses. Masna's own list shows until they have answered.

Once a week, while no agent is running, `masna serve` builds the agent images again from scratch, so Claude
Code and Codex are current (OpenCode stays at its pinned version). The image in use is replaced only once the
new one's tools start. New tool versions arrive without you checking them first: turn it off under Settings,
This computer, or with `agent_updates: off` in `masna.yml`.

Beside each model on the Workflow page is an effort level (`low` to `max` for Claude, `low` to `xhigh` for
Codex): how hard the model thinks, at the cost of time and usage. In `masna.yml` it is `efforts:`, keyed like
`models:` (`efforts: { plan: high }`). Left unset, the agent uses its own default. OpenCode steps have none.

The Workflow page lists a provider once its key or token is set; OpenCode is always listed, because its
free models need none.

## Specialist reviewers

Extra reviewers that each look for one kind of problem, chosen by the change's risk tier. Pick them on
the Workflow page, or in `masna.yml`:

```yaml
workflow:
  preset: standard
  specialists:
    high: [edge-cases, payments]
    medium: [tests]
    custom:                       # your own, up to 10
      payments: Money rounding, double charges and retries of a payment call.
```

Built in: `security`, `edge-cases`, `simplicity`, `tests` and `ux`. These add to
[what the repo policy asks for](merge-gate.md#specialist-reviewers), which the dashboard shows as
locked. Path rules are set in the policy file only. With review off, no specialist runs.

## OpenCode

OpenCode can build, review or challenge, with the models of its own service or of another provider.

```bash
masna env set OPENCODE_API_KEY                       # from opencode.ai/auth
masna project set web --model default=opencode-go/kimi-k3
masna agent build-image
```

| Model name | Paid how |
|---|---|
| `opencode-go/<model>` | The [Go](https://opencode.ai/go) subscription, within its 5-hour, weekly and monthly limits. |
| `opencode/<model>` | [Zen](https://opencode.ai/docs/zen), per token. |
| `opencode/<model>-free`, `opencode/big-pickle` | Free for a limited time, with a daily limit. |

- **Free models need no key.** When every step OpenCode runs has a free model, `OPENCODE_API_KEY` can be
  left unset.
- **A model must be chosen** for every step OpenCode runs: Masna never leaves the choice to OpenCode.
- **Free models and your code:** some providers may train on what a free model reads, and OpenCode's
  terms let it use content from unpaid accounts. Check the [model's note](https://opencode.ai/docs/zen)
  before using one on private code.
- **Review and plan steps cannot write:** OpenCode is allowed to read only, and the code is mounted
  read-only.
- Signing OpenCode in with a ChatGPT or GitHub Copilot plan is not supported yet.
- Another provider works when its key is all it needs: name the variable with
  `--agent opencode --agent-credential-env OPENROUTER_API_KEY` and pick a model such as
  `openrouter/<vendor>/<model>`.
