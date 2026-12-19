# Steps only the person can do

Give one step at a time, with the exact command or link, then re-run `masna doctor --json`.

## The agents' Claude credential (`agent-credential`)

> In a terminal of your own, run `claude setup-token` and sign in. It prints a long-lived token.
> Then run `masna env set CLAUDE_CODE_OAUTH_TOKEN` and paste it (nothing shows while you type).
> Restart `masna serve` if it is running.

With an API key instead: `masna env set ANTHROPIC_API_KEY`, then
`masna project set <id> --agent-credential-env ANTHROPIC_API_KEY`.
Codex as builder or reviewer needs `masna env set OPENAI_API_KEY`.

If doctor says the name is commented out in `.masna/.env`, `masna env set` fixes that too.

## Masna's GitHub App (`github-app`, `github-access`)

> Open the dashboard (http://127.0.0.1:4600), Factory settings, and press Connect GitHub
> (or run `masna github-app create`). GitHub asks you to confirm the App. Then install it on your
> account and choose the repos Masna may work on.

The App acts as `masna-<login>[bot]`; no personal token is needed. If a repo shows
"not installed", the person adds it on the App's installation page (the link is in
`masna github-app status` and on Factory settings).

## Branch protection (`branch-protection`)

> Protect the default branch so changes need a pull request: on GitHub, Settings, Branches (or
> Rules), add a rule for the default branch that requires a pull request.

You may offer the `gh` command for it, but run it only if they ask. A private repo on GitHub's free
plan cannot be protected; then `masna project set <id> --allow-unprotected-branch on` lets Masna work
anyway, and doctor keeps warning.

## Who approves plans (`approver`)

> Run `git config --global user.email you@example.com`, or `masna env set MASNA_USER`.

## Docker (`docker`)

> Start Docker Desktop and wait until it says it is running.

## Linear (`linear-key`, `linear-states`), only if they use Linear

> In Linear, Settings, Security & access, create a personal API key with Read and Write for the
> team, then run `masna env set LINEAR_API_KEY`.

Then `masna project set <id> --linear-team <KEY> --linear-key-env LINEAR_API_KEY`. Missing workflow
statuses are added in Linear, Settings, Teams, Workflow; doctor names them.
