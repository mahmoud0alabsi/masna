# Install and test commands per stack

`masna policy suggest` guesses from the repo's root files. Check the guess against the repo's CI
(`.github/workflows/*.yml`): the commands CI runs before its tests are usually the right ones.

| Stack | Sign | install_command | test_command |
|---|---|---|---|
| node | package-lock.json | `npm ci` | `npm test` |
| node | pnpm-lock.yaml | `pnpm install --frozen-lockfile` | `pnpm test` |
| node | yarn.lock | `yarn install --immutable` (Yarn 1: `--frozen-lockfile`) | `yarn test` |
| python | uv.lock | `uv sync` | `uv run pytest` |
| python | poetry.lock | `poetry install` | `poetry run pytest` |
| python | requirements.txt | `pip install -r requirements.txt` | `pytest` |
| go | go.mod | `go mod download` | `go test ./...` |
| rust | Cargo.toml | `cargo fetch` | `cargo test` |
| java | pom.xml | `mvn -B -q dependency:go-offline` | `mvn -B test` |
| java | build.gradle(.kts) | `./gradlew dependencies` | `./gradlew test` |
| ruby | Gemfile | `bundle install` | `bundle exec rake test` or `bundle exec rspec` |
| php | composer.json | `composer install` | `vendor/bin/phpunit` |
| dotnet | *.sln, global.json | `dotnet restore` | `dotnet test` |

Keep the tests fast and offline: a task runs them in a container with the repo's working copy
only. Tests that need a database or secrets should be left to CI (pick a test script that skips
them), or the task fails on every run.

The rest of the starter (rules, tripwires, size limits) is the example policy; risk tiers per path
are the person's call. Changes to `.masna/**` always need a person, so the policy cannot be
loosened by Masna's own PRs.
