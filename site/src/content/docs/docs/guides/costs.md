---
title: Costs and usage
description: "What you pay, where to see it, and how to spend less."
---

Masna is free and open source. You pay for the agents it runs, to their provider:

- **A Claude subscription** (the sign-in Masna sets up): runs count against your plan's usage limits,
  together with everything else you do with Claude.
- **An API key** (Anthropic, OpenAI, or another): you pay per token.
- **OpenCode:** a subscription, pay per token, or free models. See [OpenCode](../../guides/agents/#opencode).

Fix rounds for failing CI and each push also use your GitHub Actions minutes, as any pull request does.

## Plan limits

On a Claude subscription, the top bar shows how much of your plan is used, and **Insights → Usage**
shows both windows (5-hour and weekly): what is left, when each resets, whether your pace will last,
and the week so far. The line across a bar is how much of that window's time has passed.

While the dashboard is open, Masna asks Claude Code on your computer (`claude -p /usage`) once a
minute, so your own use outside Masna shows too. It costs nothing and Masna does not read Claude Code's
token. It shows the account Claude Code is signed in to. Where Claude Code is not installed or signed
in, the figures come from Masna's own runs and update when an agent runs.
An agent on an API key has no plan windows; its card shows what its runs cost instead.

## See what it spent

**Insights** shows spend by step and by model, and each task shows the cost of its runs. In a terminal:

```bash
masna cost                       # this month
masna cost web --month 2026-12   # one project, one month
```

The dollar figure is the one the agent reports, or one worked out from the token count and the price
list. With a subscription it is an estimate at API prices, not a charge. A run with no reported cost and
no price shows its tokens as **price unknown**. Add the price in `masna.yml`, in US dollars per million
tokens:

```yaml
prices:
  my-model: { input: 1.5, output: 6 }
```

**Masna does not cap spending.** Set a limit with your provider if you need one.

## What a task runs

A Standard task runs a planner, a builder and a reviewer. Each of these adds runs:

| Adds runs | Setting |
|---|---|
| Fix rounds after a blocking review | `fix_rounds` |
| A second reviewer that argues with the first | `review: debate` (Careful) |
| An agent that writes the tests first | `test_first: separate` or `hidden` (Careful) |
| Specialist reviewers, one run each | `review_lenses` in the policy, `specialists` in the workflow |
| Failing CI and your pull request comments | `ci_fix_rounds`, `fix_pr_comments` |

## Spend less

- Use the **Fast** [workflow](../../concepts/workflows/) for small changes.
- Give the large model only to the steps that need it: see
  [Models per step](../../guides/agents/#models-per-step).
- Set **Plan** to "My task is the plan" when your task is already a full spec.
- Set `max_review_lines`, so very large changes skip agent review and wait for you.
- Keep tasks small. A small task reads less code and needs fewer fix rounds.
