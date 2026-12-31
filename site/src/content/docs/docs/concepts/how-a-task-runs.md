---
title: How a task runs
description: "Every step, and who acts in it."
---

## How a task runs

<img class="only-dark" src="../../../media/figures/task-journey-dark.svg" alt="How a task runs: you ask, an agent plans, you approve; in Careful an agent writes the tests first; an agent builds, Masna tests, an agent reviews and fixes until it is clean; then a pull request, the gate, the merge and a watch on main" />
<img class="only-light" src="../../../media/figures/task-journey-light.svg" alt="How a task runs: you ask, an agent plans, you approve; in Careful an agent writes the tests first; an agent builds, Masna tests, an agent reviews and fixes until it is clean; then a pull request, the gate, the merge and a watch on main" />

Each step, in order:

1. **Request.** A task comes from the dashboard (New task), `masna task new`, a card on a
   [GitHub Projects board](../../guides/boards/), or a Linear
   issue with the `masna` label that is [yours](../../guides/linear/). Dashboard tasks get a Linear issue too, and the issue's status
   follows the task.
2. **Plan.** An agent reads the repository and writes a plan with numbered steps and the files it will
   touch. Nothing is written yet. Agents cannot edit the policy file, CI configuration or secrets, so
   the plan lists those changes apart, and reviewers do not block on them. A step that only changes files
   under `.github/` (your CI) is one Masna prepares once the PR is open: you see the exact change on the task's page,
   and it is pushed only when you press **Approve and push**. Until then the PR does not merge on its own. The rest are
   **Your manual steps**, which the PR repeats. Pushing a workflow file needs the GitHub App's **Workflows** permission. Files the change deletes are listed too. A plan waiting for you names any unmerged task or PR that changes the same files. If
   you ask for changes, your notes go back to the planner's own session, so it does not read the
   repository from the start again; the later agents see the notes too. It starts fresh, with its
   previous plan and all your notes, when the default branch has moved, when more than 55 minutes have
   passed, or when the agent, model or effort changed. A planning run that timed out or was stopped
   carries on the same way.
3. **Approval.** You approve the plan on the dashboard, with `masna task approve <id>`, or in Linear
   (move the issue to Approved or comment `/approve`; `/revise <notes>` asks for a new plan). The
   Fast workflow lets plans that touch only low-risk files start on their own. Paths your policy
   gives approvers always wait for them, and so does a plan with open questions. On the dashboard each
   question has a box for your answer; your answers go to the planner, and a box left empty keeps what
   the plan does.
4. **Write tests** (when [test first](../../concepts/workflows/#test-first) is `separate` or `hidden`). A test
   writer agent writes tests for the behaviour in your request and the plan. Masna runs them: they must
   fail on the old code. Then they are locked, so the later agents cannot change them. With
   `test_approval` on, you read them first.
5. **Build.** The builder agent (Claude Code by default, or Codex or OpenCode) makes the change in its own Docker
   container, which sees only that task's working copy and the one credential it needs. GitHub and
   Linear tokens never enter a container. Masna then runs your `install_command` and `test_command`
   itself; failing tests are a blocking finding.
6. **Local CI** (Careful). Your repository's own GitHub Actions jobs run on your machine with
   [act](https://github.com/nektos/act) before any agent reviews the change. A failing job goes
   straight back to be fixed. Workflow files come from the commit the task started from, so a change
   cannot make its own CI easier. Jobs that need secrets or macOS/Windows runners are left to GitHub.
   When the change touches the UI, the [visual check](#visual-check) opens the changed screens here, so
   the reviewer sees them too.
7. **Review.** A reviewer agent grades each finding from P1 (nitpick) to P5 (critical) and points at
   the lines and evidence. Findings at or above the workflow's `block_at` send the change back.
   A reviewer cannot run anything, but for a finding of P3 or higher it can write a test, or a change
   that should break one. Masna runs up to three a round (the
   workflow's `review_tests`) on a throwaway copy, with the same
   `test_command` and services, and the reviewer confirms or drops the finding by the output. This
   happens only when the tests passed, and each one is another test run.
   Lock files are left out of the diff it reads, and files too large for it are named so it opens them.
   [Specialist reviewers](../../concepts/workflows/#specialist-reviewers) named by your policy run after it.
   Before a reviewer runs, the change's own agent config (`.claude`, `.codex`, `.cursor`,
   `.mcp.json`, `opencode.json`, ...) is moved aside, so a change cannot set its reviewer's instructions.
8. **Challenge** (Careful, Review only). A second reviewer, from the other vendor by default,
   confirms, refutes (quoting the code) or downgrades each finding, and may add P4/P5 findings it can
   prove. The reviewer makes the final call; the PR shows each finding as agreed, downgraded,
   contested or added.
9. **Fix.** A fix agent works through the blocking findings, then the change is tested and reviewed
   again, up to the workflow's fix rounds. The reviewer gets every finding of earlier rounds and says
   which are fixed: one it does not call fixed stays open, whatever the fix agent reported.
   Specialists do not run again unless the workflow asks for it. The Review tab lists the findings by
   the round that raised them, each as fixed, still open or not a problem. After that the task opens a draft PR and stops as
   **Stuck**; Retry grants as many rounds again. It also stops at once when a fix round changes no
   code, or the fix agent says a finding is wrong or cannot be fixed. Once a task has a PR, each fix
   round is pushed to it, and it stays a draft until the review passes. Once the PR is open, you can ask for a round
   yourself (a finding you pick, or a note): it runs the same way and does not count against the
   workflow's rounds.
   A later round, a PR comment or a CI fix goes to the same fix agent session, with only what is new.
   The test writer and the builder keep theirs too, for a rewrite or a run that was stopped. A session
   starts fresh after 55 minutes or with another agent, model or effort, and the builder's and fix
   agent's also when someone else changed the code. Reviewers start fresh every round.

While an agent plans, writes tests, builds or fixes, you can **send it a note** from the task's page or
with `masna task note <task> "..."`. The agent reads it at its next step; **Stop and
redirect** (`--stop`) interrupts it first. The note is kept like a hint, so later agents and the
reviewers have it too. A note that
arrives after an agent finished goes to the next one. For Codex, those steps run on its app server,
which OpenAI calls experimental; for OpenCode, through a server inside the agent's container.
   While the PR waits for you, you can also tick findings and press **Make a follow-up task**: they
   become a new dashboard task that names them and the PR, synced to Linear or your board like any other.
10. **Pull request.** Masna pushes a `masna/*` branch and opens a PR as its bot, titled with the task's
   title. Its description puts what you need to decide first (see [The PR description](#the-pr-description)),
   with the plan, the full review and the **Proof of work** folded underneath: the test receipt, the
   plan's steps checked one by one against the diff, and before/after screenshots of UI changes.
11. **CI fix.** If CI fails on its PR, Masna reads the failed step's log and a fix agent makes the
    smallest change that makes CI pass, pushed to the same branch. A fix that changes nothing, blames
    something outside the code (a flaky runner, a missing secret) or touches `.github/` or the policy
    file is not pushed. You can turn this on for PRs you open yourself too (`fix_own_pr_ci`).
12. **PR comment fixes** (Careful). Your comments on Masna's PR send the task back to work once the
    newest comment is two minutes old: inline comments, the text of a review, and comments in the PR's
    conversation. Only your own comments count (with PRs scoped to everyone's, anyone who can write
    to the repository); bots, collaborators and Masna's own replies are ignored, and a comment that
    only thanks or approves ("LGTM", "thanks!", an emoji) starts nothing. Masna replies when it picks
    a comment up, then again once the fix is pushed, with the commit, the files it changed and a note
    on what it did: in the comment's thread for an inline comment, in the conversation for the rest.
    Once a fix with code changes is pushed, Masna resolves the inline comments' threads (reopen one if
    the fix is not right); when it changed nothing, the thread stays open for you. The fix is reviewed
    as usual, and the PR lists the comments it addressed.
13. **Conflict resolution.** When Masna's PR conflicts with the default branch, it merges main into
    the PR branch, a fix agent resolves the conflicted files keeping both sides' intent, and the
    result goes through tests, review and local CI again before it is pushed. It never pushes
    conflict markers, or a resolution that touches `.github/` or the policy file.
14. **Gate and merge.** The PR is judged like any other (see [the merge gate](../../concepts/merge-gate/)).
    In enforce mode, a PR in a tier you switched on merges without you.
15. **Watch after merge.** Masna watches your CI on the merge commit (24 hours by default) and reverts
    a merge that broke main.

Every agent step can run on its own model: see [Models per step](../../guides/agents/#models-per-step).

## Pause, cost limit and Cancel

**Pause** lets the running agent finish and keeps its answer, then starts nothing new until you press
**Resume**, which carries on from the next step. A task that has cost its limit (`max_task_cost`,
$10 unless you change it) pauses the same way, and Resume allows as much again. The limit can be
passed by the cost of one run, and a model with no known price does not count towards it.
**Cancel** stops the running agent at once.
From a terminal: `masna task pause <task>` and `masna task resume <task>`.

**Back to plan** drops what has been built and puts the plan up for approval again, so you can
approve it once more or ask for changes. It is there until the task has a pull request
(`masna task back-to-plan <task>`). **Cancel** can leave the Linear issue or board card where it is
(`masna task cancel <task> --keep-status`).

## Watching an agent

While a plan, build, review, challenge or fix agent runs, its task shows what it is doing, with a
**Watch** button: what it was asked, what it says, the files it reads and changes, the commands it
runs, its to-do list, and summaries of its thinking. After the run, **Replay** shows the same.

- The raw thinking is never available. Only a summary is, and some models send none.
- A command's output appears when the command finishes.
- Each run is saved as `runs/<run>.events.jsonl` in the task's workspace, with the agent's
  credential and anything shaped like a token blanked. The log stops at 4 MB.
- Install, test and local CI steps cannot be watched yet. An OpenCode command or edit shows once it
  has finished.

## The PR description

Masna writes every PR description in the same order, most important first, so a long change still
reads in one screen. The repository's own PR template is not used.

1. **Verdict:** ready for you, or a draft and why (blocking findings left after the fix rounds, or
   too big to review).
2. **What this PR is for:** the problem or feature, in a few sentences. The reviewer writes it from
   the task; without it, Masna uses the plan's "What will change and why" or the task's first paragraph.
3. **Blocking: fix these before merging:** only on a draft, each finding with a link to its lines.
4. **What changed:** two to four bullets from the reviewer.
5. **Needs your attention** (**Also worth a look** under blockers): findings of P3 and up that do
   not block, steps changed from the plan, and proof gaps such as tests that did not run on this commit.
6. **One proof line:** tests, local CI and screens.

Folded underneath, one click each: the **Plan**, the **Full review** (the reviewer's summary and every
finding), the **Proof of work**, and the **review comments Masna worked on**. A small footer names the
task and who approved the plan. Masna writes the whole description again after every fix round.

## Proof of work

Every PR Masna opens carries a **Proof of work** section, so you can decide without reading all the
code. The task’s **Proof** tab on the dashboard shows the same. Proof never changes the gate's verdict.

<img class="only-dark" src="../../../media/screenshots/pr-proof-dark.png" alt="Example of the proof of work in a pull request Masna opened: the test result, then the plan's three steps with links to the code and the tests that show them" />
<img class="only-light" src="../../../media/screenshots/pr-proof-light.png" alt="Example of the proof of work in a pull request Masna opened: the test result, then the plan's three steps with links to the code and the tests that show them" />

<sub>Example with made-up data. In the PR this section is folded, under the plan and the full review.</sub>

- **Test receipt:** the test command, pass and fail counts, how long it took, the new or changed tests
  and the end of the output, for the exact commit the tests ran on.
- **Plan checklist:** each of the plan's steps marked done, changed on purpose, partly done or not
  done, with links to the changed lines and tests. Masna checks every claim against the diff; a step
  not done blocks the PR like a blocking finding.
- **Visual check (optional):** what the check below found, with before and after screenshots at phone
  and desktop width. The images go to a `masna/proof` branch in the same repo that is never merged.
  They stay there after the PR is merged or closed, so its description keeps showing them. Deleting
  that branch breaks the images in every PR.

## What the planner and reviewers can do

They read the code and cannot change it: the working copy is mounted read-only, and they have no way to
run commands. To check a version or an API before saying so, Claude Code and Codex can also search the
web. Page reading is limited to package registries and official documentation, unless the workflow's
[`web_access` or `web_sites`](../workflows/) say otherwise. A finding that rests on a
fact the reviewer could not check does not block.

| Agent | Web search | Page reading |
|---|---|---|
| Claude Code | yes (the whole web) | the listed sites, plus the documentation sites Claude Code always allows |
| Codex | on the listed sites only | through that search only |
| OpenCode | no | no: it follows redirects, so it cannot be held to a list |

## Visual check

Tests rarely notice a button that is cut off. When a task changes UI files, Masna opens the changed
screens in a real browser, after the tests and before the review:

1. The build agent lists the screens to open and how to get there, such as "open `/goals`, add a goal,
   click Edit". Without a list, Masna opens the pages named in the plan.
2. Masna starts the app in Docker twice, without your change and with it, and follows those steps at
   phone (390px) and desktop (1280px) width.
3. Plain code measures each screen for text and controls that are cut off, stick out of their box, or
   make the page scroll sideways. Only what is new in this change counts.
4. A new problem is a P4 finding, so the fix agent gets it like any other blocking finding.
5. The reviewer gets the screenshots with the diff and looks for what measuring cannot see.

If the check cannot run (the app does not start, a button is not found), the task goes on and the PR
says why. To turn it on, add a `proof.screenshots` block with your start command to the policy (see
[examples/policy.yml](https://github.com/mahmoud0alabsi/masna/blob/main/examples/policy.yml)). The app has to start without a login or secrets, and
with whatever data it needs.

## Safety properties

These are covered by the test suite:

- `observe` writes nothing to GitHub from the gate; `advisory` only comments or posts a neutral check;
  only `enforce` merges, with its own identity and matching branch rules.
- The policy is read from the default branch, never from the PR being judged.
- LLM output can raise a tier, never lower it; if the API fails, the PR is treated as high risk. The
  diff is passed as marked untrusted data, and the model has no tools.
- Agents run in Docker with only their task's working copy and one credential. GitHub and Linear
  tokens stay outside the containers.
- With test first on, an agent cannot change a locked test: it is mounted read-only and restored if
  altered. With `guard_tests` on, weakening an existing test blocks the change.
- A change cannot edit its own reviewer's config, its own CI, or the policy and get it pushed by a fix.
- A fix you ask for from the dashboard runs only on a pull request Masna opened, while it is open and
  no agent is working on it, and only for the one known person who may approve the task's plan.
- Each decision is keyed by project, PR, head SHA and policy hash; a new push or policy re-judges.
- The event log is SHA-256 hash-chained; `masna ledger verify` detects edits.
