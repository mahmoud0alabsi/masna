# syntax=docker/dockerfile:1
# Masna's image: the engine, the masna CLI and the built dashboard. Run it with the host's Docker
# socket and your Masna folder mounted at the same path inside and out; see compose.yaml and the
# README ("Run with Docker"). Agents still run in their own containers, started next to this one.

ARG NODE_IMAGE=node:24-bookworm-slim

# 1. Build the dashboard (a static export the engine serves).
FROM ${NODE_IMAGE} AS dashboard
WORKDIR /app
COPY package.json package-lock.json ./
COPY dashboard/package.json dashboard/
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src src
COPY dashboard dashboard
RUN npm run dashboard:build

# 2. The engine's runtime dependencies only (the dashboard's are not needed once it is built).
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY dashboard/package.json dashboard/
RUN npm ci --omit=dev --workspaces=false --ignore-scripts --no-audit --no-fund

# 3. The Docker client: Masna drives the host's Docker through its socket; no daemon in here.
FROM docker:29-cli AS docker-cli

# 4. What runs.
FROM ${NODE_IMAGE}
ARG VERSION=dev
LABEL org.opencontainers.image.title="Masna" \
      org.opencontainers.image.description="A software factory that turns a written request into a reviewed pull request, on your own machine" \
      org.opencontainers.image.source="https://github.com/mahmoud0alabsi/masna" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${VERSION}"
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates openssh-client tini \
 && rm -rf /var/lib/apt/lists/*
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json LICENSE ./
COPY bin bin
COPY src src
COPY plugins plugins
COPY examples examples
COPY --from=dashboard /app/dashboard/out dashboard/out
COPY docker/entrypoint.sh /usr/local/bin/masna-entrypoint
RUN chmod 0755 /usr/local/bin/masna-entrypoint bin/masna && ln -s /app/bin/masna /usr/local/bin/masna
ENV MASNA_IN_CONTAINER=1 \
    MASNA_VERSION=${VERSION} \
    NODE_ENV=production
EXPOSE 4600 4601
ENTRYPOINT ["tini", "--", "masna-entrypoint"]
CMD ["serve"]
