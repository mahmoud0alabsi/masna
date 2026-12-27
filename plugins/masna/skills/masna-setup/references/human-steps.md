# Steps only the person can do

Give one step at a time, with the exact command or link, then re-run `masna doctor --json`.

## The agents' Claude credential (`agent-credential`)

> In a terminal of your own, run `masna agent login` (from Docker: `docker exec -it masna masna agent login`).
> It opens Claude's sign-in from the agents' image, so Claude Code does not need to be installed;
> open the link, sign in, paste the code back, and Masna saves the token. It needs the agents' image
> (`masna agent build-image`). Restart `masna serve` if it is running.
>
> With Claude Code installed, `claude setup-token` then `masna env set CLAUDE_CODE_OAUTH_TOKEN` works too.

With an API key instead: `masna env set ANTHROPIC_API_KEY`, then
`masna project set <id> --agent-credential-env ANTHROPIC_API_KEY`.
Codex as builder or reviewer needs `masna env set OPENAI_API_KEY`.
OpenCode needs `masna env set OPENCODE_API_KEY` (a key from opencode.ai/auth), except when it runs only free models.

## A model for OpenCode (`agent-model`)

> Choose which model OpenCode runs: on the project's Workflow page (Edit workflow, Models), or with
> `masna project set <id> --model default=<provider/model>`, for example `opencode-go/kimi-k3`.
> Free models end in `-free`; some may train on your code.

If doctor says the name is commented out in `.masna/.env`, `masna env set` fixes that too.

## Masna's GitHub App (`github-app`, `github-access`)

> Open the dashboard (http://127.0.0.1:4600), Settings, This computer, and press Connect GitHub
> (or run `masna github-app create`). GitHub asks you to confirm the App. Then install it on your
> account and choose the repos Masna may work on.

The App acts as `masna-<login>[bot]`; no personal token is needed. If a repo shows
"not installed", the person adds it on the App's installation page (the link is in
`masna github-app status` and on Settings, This computer).

## Branch protection (`branch-protection`)

> Protect the default branch so changes need a pull request: on GitHub, Settings, Branches (or
> Rules), add a rule for the default branch that requires a pull request.

It is a warning, so setup can finish without it, but a task stops at its pull request until the branch
is protected or the push is allowed. You may offer the `gh` command for it, but run it only if they ask. A private repo on GitHub's free
plan cannot be protected; then `masna project set <id> --allow-unprotected-branch on` lets Masna work
anyway, and doctor keeps warning.

## Who approves plans (`approver`)

> Run `git config --global user.email you@example.com`, or `masna env set MASNA_USER`.

## Docker (`docker`)

> Start Docker Desktop and wait until it says it is running.

## Masna's Docker image (`home-path`)

> The Masna folder must be mounted at the same path inside the container as on your computer,
> because Masna asks your Docker to mount task folders by their path:
> `-v "$HOME/.masna:$HOME/.masna" -e MASNA_HOME="$HOME/.masna"` (compose.yaml in the repo does this).
> The Docker socket must be mounted too: `-v /var/run/docker.sock:/var/run/docker.sock`.

In the image there is no git email, so the approver comes from `MASNA_USER` (in compose.yaml, or
`masna env set MASNA_USER`).

## Linear (`linear-key`, `linear-states`), only if they use Linear

> In Linear, Settings, Security & access, create a personal API key with Read and Write for the
> team, then run `masna env set LINEAR_API_KEY`.

Then `masna project set <id> --linear-team <KEY> --linear-key-env LINEAR_API_KEY`. Missing workflow
statuses are added in Linear, Settings, Teams, Workflow; doctor names them.
Until the key is set doctor only warns (`linear-key`): tasks are not picked up from Linear, tasks
started on the dashboard still run.

## GitHub board (`board-token`, `board-columns`), only if their tasks are on a GitHub Projects board

> On GitHub, Settings, Developer settings, Personal access tokens, Tokens (classic): create one with
> only the `project` scope, then run `masna env set MASNA_BOARD_TOKEN`.

Then `masna project set <id> --board https://github.com/users/<name>/projects/<number>`. Missing
columns are added on the board, in the Status field's settings; doctor names them.
Until the token is set doctor only warns (`board-token`): tasks are not picked up from the board,
tasks started on the dashboard still run.
