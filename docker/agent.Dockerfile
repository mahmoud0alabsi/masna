# Image the factory runs coding agents in. Build with: factory agent build-image
# The container gets one task's working copy at /work and only the agent credential the project names.
FROM node:25-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
RUN npm install -g @anthropic-ai/claude-code @openai/codex && npm cache clean --force
# The factory runs the container as the host user's uid with HOME=/tmp/home.
RUN mkdir -p /tmp/home && chmod 1777 /tmp/home \
 && git config --system --add safe.directory '*'
WORKDIR /work
