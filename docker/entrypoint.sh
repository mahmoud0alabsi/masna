#!/bin/sh
# Starts Masna in its image. Runs as root only long enough to find who should own what Masna writes
# (the owner of MASNA_HOME, or PUID/PGID) and the Docker socket's group, then drops to that user.
# Agents' containers run as the same user, never as root.
set -e

case "${1:-}" in
  masna | sh | bash | node | git | docker) ;;
  *) set -- masna "$@" ;;
esac

if [ -z "${MASNA_HOME:-}" ]; then
  cat >&2 <<'MSG'
masna: MASNA_HOME is not set.
Mount your Masna folder at the same path inside and outside the container, and name it:
  -v "$HOME/.masna:$HOME/.masna" -e MASNA_HOME="$HOME/.masna"
(compose.yaml in the Masna repo does this.) The same path matters: Masna asks your Docker to
mount task folders by their path, and your Docker reads that path on your computer.
MSG
  exit 64
fi

SOCK=/var/run/docker.sock
if [ ! -S "$SOCK" ] && [ -z "${DOCKER_HOST:-}" ]; then
  echo "masna: warning: no Docker socket at $SOCK. Mount it (-v /var/run/docker.sock:/var/run/docker.sock), or agents cannot run." >&2
fi

if [ "$(id -u)" != 0 ]; then
  exec "$@"
fi

mkdir -p "$MASNA_HOME"
uid="${PUID:-$(stat -c %u "$MASNA_HOME")}"
gid="${PGID:-$(stat -c %g "$MASNA_HOME")}"
if [ "$uid" = 0 ] && [ -z "${PUID:-}" ]; then
  # A folder Docker created for us belongs to root: hand an empty one to 1000:1000 rather than run as root.
  uid=1000
  gid=1000
  if [ -z "$(ls -A "$MASNA_HOME")" ]; then chown "$uid:$gid" "$MASNA_HOME"; fi
fi

groups="$gid"
if [ -S "$SOCK" ]; then groups="$groups,$(stat -c %g "$SOCK")"; fi

# A writable HOME for git and the Docker client's own settings.
export HOME=/tmp/masna-user
mkdir -p "$HOME"
chown "$uid:$gid" "$HOME"

exec setpriv --reuid="$uid" --regid="$gid" --groups="$groups" --inh-caps=-all -- "$@"
