# Doctor check ids and what to do

| id | Means | Do |
|---|---|---|
| `node` | Node older than 24 | The person installs Node 24+, then `npm install` again |
| `git`, `docker` | Not installed or not running | The person installs or starts it |
| `home` | No `.masna/masna.yml` | `masna setup --yes` |
| `home-path` | Docker image only: Docker does not see the Masna folder at the same path | human-steps.md (Docker image) |
| `agent-credential` | The agents cannot sign in | human-steps.md; restart serve afterwards |
| `agent-model` | OpenCode is on a step with no model | human-steps.md (the person picks) |
| `github-app` | No GitHub App yet | human-steps.md |
| `github-access` | The App cannot reach the repo | Install the App on that repo (human-steps.md) |
| `approver` | No email to approve plans as | human-steps.md |
| `dashboard` | Dashboard not built or stale | `npm run dashboard:build` |
| `serve` | Masna is not running | `masna serve` (ask before backgrounding it) |
| `project` | No project, or none with the pipeline on | `masna project add <id> --repo owner/name`, `masna project set <id> --pipeline on --stack <stack>` |
| `agent-image` | The agents' image is missing | `masna agent build-image` (needs Docker; minutes the first time) |
| `branch-protection` | Default branch not protected | human-steps.md |
| `policy`, `policy-test-command`, `policy-install-command` | The repo's `.masna/policy.yml` is missing or incomplete | SKILL.md step 6 |
| `linear-key` | Warning only: the Linear key is not set, so tasks are not picked up from Linear. Tasks started on the dashboard still run, and Masna is ready without it | Optional: human-steps.md when the person wants Linear |
| `linear-states` | The Linear key is set but Linear refuses it, or the team lacks a status Masna uses | human-steps.md |
| `board-token` | Warning only: the board token is not set, so tasks are not picked up from the GitHub board. Tasks started on the dashboard still run, and Masna is ready without it | Optional: human-steps.md when the person wants the board |
| `board-columns` | The board token is set but GitHub refuses it, the board lacks a column Masna uses, or two projects share one board | human-steps.md |
| `local-ci` | Local CI is on but Docker is down | Start Docker |
| `deployment` | A team deployment, where the task pipeline is not available yet | `masna init --deployment individual` if this is one person's machine |
| `pipeline` | No project has the task pipeline on (informational) | See `project` |
| `enforce` | Enforce mode needs branch rules or CI names | Follow the line; enforce is for later, after observe mode has a record |

## Symptoms

- **Tasks fail with "Not logged in"**: the agent credential is missing or commented out in
  `.masna/.env`. `masna agent login` (or `masna env set CLAUDE_CODE_OAUTH_TOKEN`), restart serve.
- **Tests fail with "not found" in every task**: `install_command` is missing from the policy.
- **"image ... is missing" after changing the stack**: `masna agent build-image`.
- **The dashboard is blank or old**: `npm run dashboard:build`, then restart serve.
- **Nothing happens on a PR**: Masna works only on the person's own PRs and its own; check
  `github_login` in `masna.yml` or the App's owner, and `masna github-app status`.
