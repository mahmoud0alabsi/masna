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
npm install            # engine and dashboard (npm workspaces)
npm test               # engine tests: node --test, TypeScript run directly on Node 24
npm run typecheck
npm run dashboard:test
npm run dashboard:build  # builds the dashboard (once, and after pulling dashboard changes)
npm run pack:check     # the npm package: build, check what ships, test-install it
```

- Release notes are `releases/X.Y.Z.md`, shown in the dashboard, on the website and on the GitHub
  Release. Asked to prepare a release, draft `releases/next.md` from the commits since the last tag, in
  plain words for the person using Masna; `npm run release` names and dates it.

- `src/` the engine: `cli.ts` (the `masna` command), `setup/` (doctor checks, setup wizard,
  `env set`, repo guessing; `api/setup-work.ts` is the same work behind the dashboard's buttons), `api/` (the dashboard's JSON API), `tasks/`, `agents/`, `gate.ts`,
  `ledger.ts`. `dashboard/` is the Next.js dashboard, exported to static files that `masna serve`
  serves. `desktop/` is the desktop app around both (site/src/content/docs/docs/guides/desktop.md), with its own lockfile. `test/`
  holds the engine's and the app's tests.
- Development runs `src/` directly; keep imports with their `.ts` extension. Only the npm package is
  compiled (`npm run build` to `dist/`, see docs/releasing.md), so files that `src/` reads at run
  time must sit at the same depth in `dist/` and be listed in `package.json`'s `files`.
- Every check, hint and message names env vars, never their values.
- Terminal looks live in `src/ui.ts` (picocolors, ✓ ! ✗ symbols, error format), `src/cli-help.ts`
  (the one-screen help; per-command help is cut from `FULL_HELP`) and `src/setup/clack-io.ts` (the
  guided `masna setup`). Colour and prompts are for a person at a terminal only: `--json`, pipes and
  `--yes` must stay plain and unchanged.
- Every name is `masna`: the command, the `.masna/` home and repo policy, `masna.yml`, `MASNA_*`,
  `masna/gate` and `masna/*` branches. Take them from `src/names.ts` instead of writing them by hand.
