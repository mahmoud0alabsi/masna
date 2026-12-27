# How Masna works

[Back to the README](../README.md)

## How a task runs

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="figures/task-journey-dark.svg">
  <img src="figures/task-journey-light.svg" alt="How a task runs: you ask, an agent plans, you approve; in Careful an agent writes the tests first; an agent builds, Masna tests, an agent reviews and fixes until it is clean; then a pull request, the gate, the merge and a watch on main">
</picture>

Each step, in order:

1. **Request.** A task comes from the dashboard (New task), `masna task new`, a card on a
   [GitHub Projects board](setup.md#github-projects-board-optional), or a Linear
   issue with the `masna` label that is [yours](setup.md#linear-optional). Dashboard tasks get a Linear issue too, and the issue's status
   follows the task.
2. **Plan.** An agent reads the repository and writes a plan with numbered steps and the files it will
   touch. Nothing is written yet. A plan waiting for you names any unmerged task or PR that changes the same files. If
   you ask for changes, the planner gets its previous plan and all your notes, and the later agents see
   the notes too.
3. **Approval.** You approve the plan on the dashboard, with `masna task approve <id>`, or in Linear
   (move the issue to Approved or comment `/approve`; `/revise <notes>` asks for a new plan). The
   Fast workflow lets plans that touch only low-risk files start on their own. Paths your policy
   gives approvers always wait for them.
4. **Write tests** (when [test first](workflows.md#test-first) is `separate` or `hidden`). A test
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
   [Specialist reviewers](merge-gate.md#specialist-reviewers) named by your policy run after it.
   Before a reviewer runs, the change's own agent config (`.claude`, `.codex`, `.cursor`,
   `.mcp.json`, `opencode.json`, ...) is moved aside, so a change cannot set its reviewer's instructions.
8. **Challenge** (Careful, Review only). A second reviewer, from the other vendor by default,
   confirms, refutes (quoting the code) or downgrades each finding, and may add P4/P5 findings it can
   prove. The reviewer makes the final call; the PR shows each finding as agreed, downgraded,
   contested or added.
9. **Fix.** A fix agent works through the blocking findings, then the change is tested and reviewed
   again, up to the workflow's fix rounds. After that the task opens a draft PR and stops as
   **Stuck**; Retry grants as many rounds again. Once the PR is open, you can ask for a round
   yourself (a finding you pick, or a note): it runs the same way and does not count against the
   workflow's rounds.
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
14. **Gate and merge.** The PR is judged like any other (see [the merge gate](merge-gate.md)).
    In enforce mode, a PR in a tier you switched on merges without you.
15. **Watch after merge.** Masna watches your CI on the merge commit (24 hours by default) and reverts
    a merge that broke main.

Every agent step can run on its own model: see [Models per step](workflows.md#models-per-step).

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

## Watching an agent

While a plan, build, review, challenge or fix agent runs, its task shows what it is doing, with a
**Watch** button: what it was asked, what it says, the files it reads and changes, the commands it
runs, its to-do list, and summaries of its thinking. After the run, **Replay** shows the same.

- The raw thinking is never available. Only a summary is, and some models send none.
- A command's output appears when the command finishes.
- Each run is saved as `runs/<run>.events.jsonl` in the task's workspace, with the agent's
  credential and anything shaped like a token blanked. The log stops at 4 MB.
- OpenCode runs cannot be watched yet, and neither can install, test and local CI steps.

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

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/pr-proof-dark.png">
  <img src="screenshots/pr-proof-light.png" alt="Example of the proof of work in a pull request Masna opened: the test result, then the plan's three steps with links to the code and the tests that show them">
</picture>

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
[examples/policy.yml](../examples/policy.yml)). The app has to start without a login or secrets, and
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
