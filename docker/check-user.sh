#!/bin/bash
# Checks that Masna's image does not run Masna as root. CI runs it before publishing; locally:
#   docker build -t masna:check . && docker/check-user.sh masna:check
# The Masna folder is a Docker volume owned by a made-up user, so ownership is real everywhere (a
# folder shared from a Mac hides it). Not covered: Docker Desktop's shared folders, rootless Docker.
set -euo pipefail
IMAGE="${1:?usage: docker/check-user.sh <image>}"
ID=4321
NAME="masna-check-$$"
MH=/masna-home

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; docker volume rm "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; docker logs "$NAME" 2>&1 | tail -20 >&2 || true; exit 1; }
ok() { echo "ok: $*"; }

# A folder of user 4321, with files an older image left owned by root: a secrets file, and a file
# with a second hard link, which must not be touched.
docker volume create "$NAME" >/dev/null
docker run --rm --network none -v "$NAME:$MH" --entrypoint sh "$IMAGE" -c \
  "touch $MH/.env && chmod 600 $MH/.env && touch $MH/linked && ln $MH/linked $MH/linked2 && chown $ID:$ID $MH"

docker run -d --name "$NAME" --security-opt no-new-privileges:true \
  -v /var/run/docker.sock:/var/run/docker.sock -v "$NAME:$MH" -e MASNA_HOME="$MH" "$IMAGE" >/dev/null

up=
for _ in $(seq 1 30); do
  if docker exec "$NAME" node -e 'fetch("http://127.0.0.1:4600/").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' 2>/dev/null; then up=1; break; fi
  sleep 1
done
[ -n "$up" ] || fail "the server did not answer on port 4600"
ok "the server starts, also with a .env that belonged to root"

[ "$(docker exec "$NAME" stat -c %u "$MH/.env")" = "$ID" ] || fail ".env still belongs to root"
[ "$(docker exec "$NAME" stat -c %u "$MH/linked")" = 0 ] || fail "a hard-linked file was handed over"
docker exec "$NAME" test -e "$MH/.masna-owner-repaired" || fail "the repair did not leave its marker"
ok "root's files were handed over, hard links left alone"

# Every process but tini (PID 1) is the folder's owner. Read from outside, so no exec is in the list.
procs="$(docker top "$NAME" -eo pid,uid,args | tail -n +2)"
others="$(echo "$procs" | grep -v 'tini -- masna-entrypoint' || true)"
echo "$others" | grep -q 'masna serve' || fail "no server process found in: $procs"
wrong="$(echo "$others" | awk -v id="$ID" '$2 != id')"
[ -z "$wrong" ] || fail "processes that are not user $ID: $wrong"
ok "the server runs as user $ID"

printf 'x\n' | docker exec -i "$NAME" masna env set MASNA_CHECK >/dev/null || fail "masna env set through docker exec"
roots="$(docker exec "$NAME" find "$MH" ! -uid "$ID" ! -name 'linked*')"
[ -z "$roots" ] || fail "files in the Masna folder that are not user $ID's: $roots"
ok "docker exec masna writes files as user $ID"

[ "$(docker exec "$NAME" masna-as-user id -u)" = "$ID" ] || fail "masna-as-user is not user $ID"
docker exec "$NAME" masna-as-user docker version >/dev/null || fail "user $ID cannot use the Docker socket"
ok "user $ID can use the Docker socket"

# Refusals: exit 78 with a message. And a valid PUID works, so a broken image cannot pass as "refused".
[ "$(docker run --rm --network none -e PUID=4322 -e MASNA_HOME=/tmp/mh "$IMAGE" sh -c 'id -u' 2>/dev/null)" = 4322 ] || fail "PUID=4322 did not work"
for env in PUID=0 PUID=00 PUID=abc PUID=12345678901 PGID=0; do
  code=0
  docker run --rm --network none -e "$env" -e MASNA_HOME=/tmp/mh "$IMAGE" sh -c true >/dev/null 2>&1 || code=$?
  [ "$code" = 78 ] || fail "$env: expected exit 78 (refused), got $code"
done
ok "PUID=0, PGID=0 and bad values are refused; a valid PUID works"

[ -n "$(docker run --rm --network none --tmpfs /ro:ro -e MASNA_HOME=/ro "$IMAGE" --version)" ] || fail "--version needs a writable folder"
ok "--version works without a writable folder"
