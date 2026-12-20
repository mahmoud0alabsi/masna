# Run with Docker

Masna's image, `ghcr.io/mahmoud0alabsi/masna`, holds the engine, the `masna` command and the built
dashboard. With it you need only Docker: no clone, no Node, no npm.

## Start

In any empty folder, get [compose.yaml](../compose.yaml), then start:

```bash
curl -fsSLO https://raw.githubusercontent.com/mahmoud0alabsi/masna/main/compose.yaml
export MASNA_USER=you@example.com                      # the email you approve plans as
docker compose run --rm --service-ports masna setup    # once, interactive
docker compose up -d                                   # http://127.0.0.1:4600
```

`setup` is the same walk-through as from a clone: it creates `~/.masna`, Masna's GitHub App (open
the link it prints; the page is on http://127.0.0.1:4601), adds your repo, builds the agents' image
and signs the agents in to Claude.

Without compose:

```bash
docker run --rm -it \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.masna:$HOME/.masna" -e MASNA_HOME="$HOME/.masna" \
  -p 127.0.0.1:4601:4601 \
  ghcr.io/mahmoud0alabsi/masna setup

docker run -d --name masna --restart unless-stopped \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.masna:$HOME/.masna" -e MASNA_HOME="$HOME/.masna" \
  -e MASNA_USER=you@example.com \
  -p 127.0.0.1:4600:4600 \
  ghcr.io/mahmoud0alabsi/masna
```

Every other command runs in the container: `docker exec -it masna masna doctor`,
`docker exec -it masna masna agent login`. `alias masna='docker exec -it masna masna'` makes them
read like a local install.

## What it mounts, and why

**Your Docker's socket** (`/var/run/docker.sock`). Masna runs every agent step, the visual check and
local CI in containers. In the image it starts them through your Docker, next to its own container,
with the same limits as from a clone: one task's files, no network for read-only steps, CPU and
memory caps, your user rather than root. Access to the socket is control of your Docker, the same
trust Masna has when it runs on your machine. The agents never get the socket.

**Your Masna folder, at the same path on both sides** (`$HOME/.masna:$HOME/.masna` and
`MASNA_HOME=$HOME/.masna`). It holds `masna.yml`, `.env` (secrets), the GitHub App's key, the
database, logs and the workspaces agents edit. When Masna asks your Docker to mount a task's folder,
your Docker reads that path on your computer, so the path has to be the same inside and out. A
Docker named volume does not work for this reason. `masna doctor` checks it (`home-path`).

Masna runs as the folder's owner (or `PUID`/`PGID` if you set them), so the files it writes are yours.

**Ports, on 127.0.0.1 only.** 4600 is the dashboard, 4601 the GitHub App page during setup. Without
a password the dashboard answers only to `localhost`. To reach it from elsewhere, set
`MASNA_DASHBOARD_PASSWORD`.

## Updating

```bash
docker compose pull && docker compose up -d
```

Nothing is lost: everything lives in `~/.masna`. `masna --version` (or Factory settings) shows the
version that is running. `:latest` is the newest release; `:edge` is built from every push to main.

## Already using Masna from a clone

Point the mount at your existing folder, at its own path:
`-v /path/to/masna/.masna:/path/to/masna/.masna -e MASNA_HOME=/path/to/masna/.masna`. Stop
`masna serve` first; both should not run at once.

## Releasing (maintainers)

```bash
npm run release            # 0.1.0 -> 0.1.1; or: npm run release minor | major
git push --follow-tags
```

`npm run release` checks you are on a clean main, runs the typecheck and tests, bumps
`package.json`, and makes the commit and the `vX.Y.Z` tag. The push starts
[.github/workflows/image.yml](../.github/workflows/image.yml): it builds the image for amd64 and
arm64, publishes `:X.Y.Z`, `:X.Y` and `:latest` to GitHub's registry with the repo's own token, and
writes a GitHub Release with notes from the commits. Every push to main also publishes `:edge`.
