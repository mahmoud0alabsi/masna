# syntax=docker/dockerfile:1
# Masna's image: the engine, the masna CLI and the built dashboard. Run it with the host's Docker
# socket and your Masna folder mounted at the same path inside and out; see compose.yaml and the
# README ("Run with Docker"). Agents still run in their own containers, started next to this one.

ARG NODE_IMAGE=node:24-bookworm-slim

# Stages 1 and 2 make the same files on any processor, so they run once, on the builder's own
# platform, and every platform's image copies them: no slow, emulated npm or Next.js.

# 1. Build the dashboard (a static export the engine serves).
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS dashboard
WORKDIR /app
COPY package.json package-lock.json ./
COPY dashboard/package.json dashboard/
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src src
COPY dashboard dashboard
# The example project of the first-launch tour is recorded from the engine after the build.
COPY site/demo site/demo
COPY examples examples
RUN npm run dashboard:build

# 2. The engine's runtime dependencies only (the dashboard's are not needed once it is built).
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY dashboard/package.json dashboard/
RUN npm ci --omit=dev --workspaces=false --ignore-scripts --no-audit --no-fund
# Compiled code (a .node module, or a program such as esbuild's) runs only on the processor it was
# installed for: then this stage cannot be shared between platforms.
RUN native="$(find node_modules -type f \( -name '*.node' -o -name '*.so' -o -size +3c \) \
      -exec sh -c 'for f; do [ "$(head -c 4 "$f" | od -An -tx1 | tr -d " ")" = 7f454c46 ] && echo "$f"; done; true' sh {} +)"; \
    if [ -n "$native" ]; then echo "compiled code found, remove --platform from this stage: $native" >&2; exit 1; fi

# 3. The Docker client: Masna drives the host's Docker through its socket; no daemon in here.
FROM docker:29-cli AS docker-cli

# 4. What runs.
FROM ${NODE_IMAGE}
LABEL org.opencontainers.image.title="Masna" \
      org.opencontainers.image.description="A software factory that turns a written request into a reviewed pull request, on your own machine" \
      org.opencontainers.image.source="https://github.com/mahmoud0alabsi/masna" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
# Changes every week in CI (the workflow passes the week), so Debian's fixes arrive despite the cache.
ARG APT_REFRESH=none
# The base image's npm, npx, corepack and yarn go: Masna does not use them in here, and they carry
# vulnerabilities of their own (npm's tar). Agents install packages in their own containers.
RUN export DEBIAN_FRONTEND=noninteractive \
 && apt-get update \
 && apt-get upgrade -y \
 && apt-get install -y --no-install-recommends git ca-certificates openssh-client tini \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json LICENSE ./
COPY bin bin
COPY src src
COPY plugins plugins
COPY examples examples
COPY releases releases
COPY --from=dashboard /app/dashboard/out dashboard/out
COPY docker/entrypoint.sh /usr/local/bin/masna-entrypoint
COPY docker/as-user.sh /usr/local/bin/masna-as-user
# Root's folder for the HOME of Masna's user (see masna-as-user).
RUN mkdir -p /var/lib/masna && chmod 0755 /var/lib/masna
COPY docker/masna.sh /usr/local/bin/masna
RUN chmod 0755 /usr/local/bin/masna-entrypoint /usr/local/bin/masna-as-user /usr/local/bin/masna bin/masna
ENV MASNA_IN_CONTAINER=1 \
    NODE_ENV=production
EXPOSE 4600 4601
# Last, because the version changes on almost every build and every RUN after ARG would run again.
ARG VERSION=dev
LABEL org.opencontainers.image.version="${VERSION}"
ENV MASNA_VERSION=${VERSION}
ENTRYPOINT ["tini", "--", "masna-entrypoint"]
CMD ["serve"]
