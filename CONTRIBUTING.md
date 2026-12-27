# Contributing to Masna

Masna is a solo-developer tool first, and changes should keep that experience simple. Bug reports,
ideas and pull requests are welcome.

## Development setup

```bash
npm install                 # engine + dashboard (npm workspaces)
npm test                    # engine tests (node --test, TypeScript run directly)
npm run typecheck
npm run dashboard:dev       # dashboard on :4610, proxying /api to the engine on :4600
npm run dashboard:build     # build the static dashboard that `serve` uses (npm install does not)
npm run dashboard:test
```

Layout: `src/` the engine (CLI, gate, ledger, task pipeline, agents, GitHub and Linear clients, API),
`dashboard/` the Next.js dashboard (its icons and the bot's picture are in `dashboard/public/brand/`),
`desktop/` the Mac app ([the desktop app](https://mahmoud0alabsi.github.io/masna/docs/guides/desktop/)),
`site/` the website and the user docs (`site/src/content/docs/docs/`),
`test/` the engine's and the app's tests, `examples/` sample `masna.yml`, `policy.yml` and App manifest, `docs/`
notes for maintainers, `docs/brand/` the Masna logo and README banner, `docs/figures/` the diagrams (SVG, one light and one
dark file each), and `docs/screenshots/` the screenshots.

The engine runs TypeScript directly on Node 24 (type stripping), so there is no build step. GitHub is
the only git host supported.

## Before you start

- For anything bigger than a small fix, open an issue first and describe the problem and the change
  you have in mind, so we can agree on the approach before you write code.
- Keep each PR to one change. A feature, its tests and its docs update belong together; an
  unrelated refactor does not.

## Making the change

1. Branch from `main` with a short prefix: `feat/…`, `fix/…`, `docs/…` or `chore/…`.
2. Add or update tests with the change: engine tests in `test/`, dashboard tests in `dashboard/test/`.
   Tests run TypeScript directly with `node --test`.
3. Before you push, run:
   ```bash
   npm test
   npm run typecheck
   npm run dashboard:test
   npm run dashboard:build      # if you touched the dashboard
   ```
4. Update the docs when behaviour, a command, a flag or a setting changes: the matching page in
   [docs/](docs), and the [README](README.md) if it mentions it. They should always match `main`.
5. Write commit messages as `type: what changed`, for example
   `feat: resolve merge conflicts on Masna's own PRs` or `fix(linear): ...`.

## Conventions

- **Safety first.** Changes must keep the [safety properties](https://mahmoud0alabsi.github.io/masna/docs/concepts/how-a-task-runs/#safety-properties): the policy is read
  from the default branch, an AI can only raise risk, agents never see GitHub or Linear tokens, and
  nothing merges without a judged head SHA. A change that weakens one needs a test that shows why it
  is still safe.
- **No secrets, ever.** `masna.yml` holds names of env vars only; values live in `.masna/.env`,
  which is git-ignored. Never commit `.masna/`, keys, tokens or logs.
- **Plain words in the UI.** Dashboard text, CLI output and PR comments say what happened and what to
  do next in short, plain sentences, without internal jargon.
- **Solo developer first.** New features should work on one machine with SQLite and no extra
  services. Team-only behaviour must not make the solo setup harder.
- **Dependencies.** Add a new dependency only when it clearly earns its place, and say why in the PR.

## Pull requests

Describe what changed and why, how you tested it, and include before and after screenshots for any
dashboard change.

## Releases

Maintainers cut a release with `npm run release` (or `npm run release minor | major`) on a clean
main, then `git push --follow-tags`. GitHub publishes the Docker image, writes the release
notes and stages the npm package for a maintainer's approval; see [Releasing](docs/releasing.md).

## License of your contribution

Your contribution is licensed under the AGPL v3, like the rest of Masna. By opening a pull request, you
also allow the project's owner, Mahmoud Alabsi, to release your contribution under other licenses later,
such as MIT.
