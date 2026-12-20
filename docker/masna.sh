#!/bin/sh
# `masna` on the image's PATH, so `docker exec masna masna ...` runs as the same user as the server.
exec /usr/local/bin/masna-as-user /app/bin/masna "$@"
