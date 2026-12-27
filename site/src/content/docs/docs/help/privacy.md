---
title: Privacy and data
description: "What stays on your computer, what leaves it, and what agents can reach."
---

Masna runs on your computer. It has no server of its own, needs no account, and sends no usage data to
its makers.

## What stays on your computer

Everything Masna keeps is in [its folder](../../reference/secrets/), `~/.masna` by default: settings,
your keys, the database with tasks, decisions and spend, the working copies of your repos, and a log of
each agent run. The one exception is the desktop app, which keeps its window settings and log in the
system's usual app folders: see [Uninstall](../../help/uninstall/).

## What leaves it

| Goes to | What | When |
|---|---|---|
| Your agent's provider (Anthropic, OpenAI, or the one you chose for OpenCode) | The task, the plan, your rules and memory notes, the code and command output the agent reads, and screenshots for review | Every agent run |
| The same providers | A request for their list of models, with no code and no model call | When you connect them, and once a day |
| GitHub | Branches, pull requests with the plan and the review, comments, checks, and before and after screenshots on the `masna/proof` branch | While Masna works on your repo |
| Linear or a GitHub board | Task titles and descriptions, plans, status and links | Only if you connect one |
| Anthropic | The title and diff of a pull request | Only if your policy turns on the AI risk check (`llm.enabled`) and an API key is set |
| npm, GitHub and Docker registries | Requests for new versions, images and packages | Update checks, image builds, and your own install command |

What a provider keeps, and whether it trains on it, depends on your plan with them. Some free OpenCode
models may train on what they read: see [OpenCode](../../guides/agents/#opencode). The agent tools are
other companies' software and may send their own usage data.

On a public repository, pull requests, their descriptions and the screenshots are public.

## What agents can reach

Agents run only in Docker containers.

- A container sees **one task's working copy**, not your home folder or your other projects.
- Without a password, the dashboard needs a sign-in made from a key in Masna's folder, on `localhost`
  too. No agent, test or local CI container is given that key.
- It gets **one credential**, the key of the agent it runs. GitHub and Linear tokens never enter it.
- Agent containers **have network access**, because the agent has to reach its provider. An agent that
  was tricked, for example by text planted in a repository, could send away the code it sees or its own
  key.
- Your repo's install and test commands run in a container with network access and no credential. So
  does your app during the visual check.
- [Local CI](../../concepts/how-a-task-runs/) (on in the Careful workflow) runs your repo's GitHub Actions
  jobs on your computer. The container that starts them holds your Docker socket; the jobs do not, and
  they use your computer's network.

Masna narrows the risk: whatever a planning or review agent writes is thrown away (Claude Code and
OpenCode may only read in those steps), a change's own agent settings are moved aside before it is
reviewed, and text aimed at AI reviewers always sends a pull request to you. Point Masna at repositories
you trust, and use keys you can revoke.

## Turning things off

- `MASNA_NO_UPDATE_CHECK=1` stops the daily version check of `masna serve`, `masna doctor` and the
  desktop app.
- `agent_updates: off` in `masna.yml` stops the weekly rebuild of the agent images.
- Leaving `llm` off in the policy (the default) keeps the risk check to plain rules.

To remove it all, see [Uninstall](../../help/uninstall/).
