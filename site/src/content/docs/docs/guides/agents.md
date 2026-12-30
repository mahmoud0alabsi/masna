---
title: Agents and models
description: "A provider and model for each step."
---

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

The steps are `plan`, `tests` (the test writer), `build`, `review`, `specialists` (the specialist reviewers), `challenge`, `fix`, `pr_comments`, `ci_fix` and `conflict`.
The model picks the agent: names with a `/` (`provider/model`) run on OpenCode, names starting with
`claude-` and Claude Code's aliases (`opus`, `sonnet`, `haiku`) on Claude Code, and anything else on
Codex. An agent's name (`claude-code`, `codex`, `opencode`) picks it with its own default model. Steps
left unset follow `default`, except `specialists`, which runs as `review` does until you pick a model
for it, and a `reviewer` that `masna.yml` names apart from the builder, and the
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
  read-only. They get no web access (see
  [what the planner and reviewers can do](../../concepts/how-a-task-runs/#what-the-planner-and-reviewers-can-do)).
- Signing OpenCode in with a ChatGPT or GitHub Copilot plan is not supported yet.
- Another provider works when its key is all it needs: name the variable with
  `--agent opencode --agent-credential-env OPENROUTER_API_KEY` and pick a model such as
  `openrouter/<vendor>/<model>`.
