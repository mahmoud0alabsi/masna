#!/bin/sh
# Starts Masna in its image: checks the mounts, then runs the command as the owner of MASNA_HOME
# (masna-as-user), never as root. Agents' containers run as the same user.
set -e

case "${1:-}" in
  masna | sh | bash | node | git | docker) ;;
  *) set -- masna "$@" ;;
esac

# Commands that need no Masna folder: the version and the help (as user 1000, whatever the folder).
if [ "$1" = masna ]; then
  case "${2:-}" in
    --version | -v | version | --help | -h | help) unset MASNA_HOME; exec "$@" ;;
  esac
fi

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

exec masna-as-user --repair "$@"
