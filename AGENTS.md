# AGENTS.md

Masna (مصنع) is a software factory that runs on one developer's machine: it turns a written task
into a reviewed pull request, with coding agents working in Docker. This file is for coding agents,
both those setting Masna up for someone and those changing its code.

## Setting up or running Masna for someone

Follow the skill in [plugins/masna/skills/masna-setup/SKILL.md](plugins/masna/skills/masna-setup/SKILL.md).
In short:

- `masna setup --yes [--repo owner/name] [--stack node]` does what it can without asking, then
  lists what is left. `masna doctor --json` is the source of truth: each check has an `id`, a
  `status` (`ok`, `warn`, `fix`) and, when it fails, `fix.who` (`you`, `cli`, `repo`) and maybe
  `fix.command`. Loop on it until `ready` is true.
- Never ask for, read or print a secret. The person stores tokens with `masna env set NAME`
  (echo off). Do not read `.masna/.env`; `masna env list` shows names only.
- Ask before creating the GitHub App, committing to the person's repo, or changing branch rules.

## Working on Masna's code

```bash
npm install            # engine and dashboard (npm workspaces); builds the dashboard
npm test               # engine tests: node --test, TypeScript run directly on Node 24
npm run typecheck
npm run dashboard:test
npm run dashboard:build
```

- `src/` the engine: `cli.ts` (the `masna` command), `setup/` (doctor checks, setup wizard,
  `env set`, repo guessing), `api/` (the dashboard's JSON API), `tasks/`, `agents/`, `gate.ts`,
  `ledger.ts`. `dashboard/` is the Next.js dashboard, exported to static files that `masna serve`
  serves. `test/` holds the engine's tests.
- There is no build step for the engine; keep imports with their `.ts` extension.
- Every check, hint and message names env vars, never their values.
- Every name is `masna`: the command, the `.masna/` home and repo policy, `masna.yml`, `MASNA_*`,
  `masna/gate` and `masna/*` branches. Take them from `src/names.ts` instead of writing them by hand.
