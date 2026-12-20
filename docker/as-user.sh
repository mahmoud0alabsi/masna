#!/bin/sh
# Runs a command as the user Masna works as in its image: the owner of MASNA_HOME (or PUID/PGID), in
# the Docker socket's group. The server starts through it, and so does `masna` from `docker exec`,
# which Docker runs as root: files in the Masna folder are always yours, never root's.
#   masna-as-user [--repair] <command> [args]
# --repair (only the entrypoint passes it) first hands over files an older image left owned by root.
set -e
repair=
if [ "${1:-}" = --repair ]; then repair=1; shift; fi
if [ "$(id -u)" != 0 ]; then exec "$@"; fi

die() { echo "masna: $*" >&2; exit 78; }

for v in "${PUID:-}" "${PGID:-}"; do
  case "$v" in
    *[!0-9]*) die "PUID and PGID must be numbers, like 1000 (got \"$v\")." ;;
    ??????????*) die "PUID and PGID must be user and group ids, like 1000 (got \"$v\")." ;;
  esac
done
if [ -n "${PUID:-}" ] && [ "$PUID" -eq 0 ]; then
  die "PUID=0 would run Masna and its agents as root, which the agents refuse. Set your own user id (id -u), or leave PUID out."
fi
if [ -n "${PGID:-}" ] && [ "$PGID" -eq 0 ]; then
  die "PGID=0 would give Masna root's group. Set your own group id (id -g), or leave PGID out."
fi

# Rootless Docker or userns-remap: ids in here are not the ids on your computer, so ownership in the
# Masna folder cannot be read or fixed from inside. Masna does not support that yet.
userns=
if [ "$(awk 'NR == 1 { print $1, $2, $3 }' /proc/self/uid_map)" != "0 0 4294967295" ]; then userns=1; fi

uid="${PUID:-1000}"
gid="${PGID:-1000}"
if [ -n "${MASNA_HOME:-}" ]; then
  mkdir -p "$MASNA_HOME"
  owner="$(stat -c %u "$MASNA_HOME")"
  if [ "$owner" != 0 ]; then
    uid="${PUID:-$owner}"
    gid="${PGID:-$(stat -c %g "$MASNA_HOME")}"
  elif [ -z "$(ls -A "$MASNA_HOME")" ]; then
    # A folder Docker just created for us belongs to root: an empty one is handed over.
    chown "$uid:$gid" "$MASNA_HOME"
  fi

  # Older images ran `docker exec masna masna ...` as root, which could leave root's files here (such
  # as .env), unreadable for Masna now. Hand them over, once, and only where the owner is certain:
  # a user owns the folder; no user namespace; not Docker Desktop's shared folders, where files made on
  # the Mac show as root and root's files have no real owner. Hard links are left alone, so the walk
  # never changes a file outside the folder.
  marker="$MASNA_HOME/.masna-owner-repaired"
  if [ -n "$repair" ] && [ "$owner" != 0 ] && [ -z "$userns" ] && [ ! -e "$marker" ] &&
    [ "$(findmnt -n -o FSTYPE --target "$MASNA_HOME" 2>/dev/null)" != fakeowner ]; then
    find "$MASNA_HOME" -xdev -uid 0 \( -type d -o -links 1 \) -execdir chown -h "$uid:$gid" {} + ||
      echo "masna: warning: some of root's files in $MASNA_HOME could not be handed to user $uid." >&2
    linked="$(find "$MASNA_HOME" -xdev -uid 0 ! -type d -links +1 -print 2>/dev/null | head -5)"
    if [ -n "$linked" ]; then
      echo "masna: warning: these files belong to root and are hard links, so they were left as they are:" >&2
      echo "$linked" >&2
    fi
    touch "$marker" && chown -h "$uid:$gid" "$marker" || true
  fi
fi

groups="$gid"
SOCK=/var/run/docker.sock
if [ -S "$SOCK" ]; then groups="$groups,$(stat -c %g "$SOCK")"; fi

# A writable HOME for git and the Docker client's own settings, in a folder only root can change, so
# Masna's user cannot swap it for a link.
export HOME=/var/lib/masna/home
mkdir -p "$HOME"
chown -h "$uid:$gid" "$HOME"

if [ -n "${MASNA_HOME:-}" ] &&
  ! setpriv --reuid="$uid" --regid="$gid" --groups="$groups" --inh-caps=-all -- test -w "$MASNA_HOME"; then
  if [ -n "$userns" ]; then
    die "user $uid cannot write to $MASNA_HOME. This looks like rootless Docker (or userns-remap), which Masna's image does not support yet; install Masna with npm instead."
  fi
  die "user $uid cannot write to $MASNA_HOME. On your computer, run: sudo chown -R \"\$(id -u):\$(id -g)\" \"$MASNA_HOME\""
fi
exec setpriv --reuid="$uid" --regid="$gid" --groups="$groups" --inh-caps=-all -- "$@"
