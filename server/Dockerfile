# The review server, with everything it runs: Lean, the Lean tools and the command line of the model.
# Build it from the root of the repository, whose directions it carries.
# hadolint global ignore=DL3008

FROM ghcr.io/astral-sh/uv:0.14.0 AS uv

FROM debian:trixie-slim AS lean-tools
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=uv /uv /usr/local/bin/
ENV UV_PROJECT_ENVIRONMENT=/opt/lean-tools \
  UV_PYTHON_DOWNLOADS=never \
  UV_COMPILE_BYTECODE=1
WORKDIR /build
COPY server/lean-tools/ ./
RUN uv sync --locked --no-cache

FROM debian:trixie-slim AS elan
ADD https://github.com/leanprover/elan/releases/latest/download/elan-x86_64-unknown-linux-gnu.tar.gz /tmp/
# The installer is elan itself, which acts as the program it is called as.
RUN mkdir /elan \
  && tar -xzf /tmp/elan-*.tar.gz -C /tmp \
  && install -m 755 /tmp/elan-init /elan/elan \
  && ln -s elan /elan/lake \
  && ln -s elan /elan/lean

FROM debian:trixie-slim AS claude
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*
# The installer checks what it downloads, and leaves a link to the program under the home directory.
RUN curl -fsSL -o /tmp/install.sh https://claude.ai/install.sh \
  && bash /tmp/install.sh \
  && install -m 755 "$(readlink -f "$HOME/.local/bin/claude")" /claude

FROM oven/bun:1.5.0-slim AS server
WORKDIR /build
COPY package.json bun.lock ./
COPY worker/package.json ./worker/
COPY server/package.json ./server/
RUN bun install --frozen-lockfile --production --ignore-scripts
COPY protocol.ts ./
COPY server/config.toml ./server/
COPY server/src ./server/src
WORKDIR /build/server
RUN bun run build

FROM debian:trixie-slim
# `lake` calls curl and git, the Lean tools call ripgrep, and the language server needs a time zone.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bubblewrap \
    ca-certificates \
    curl \
    git \
    just \
    python3 \
    ripgrep \
    socat \
    tzdata \
  && rm -rf /var/lib/apt/lists/* \
  && install -d -o 65532 -g 65532 /state
COPY --from=lean-tools /opt/lean-tools /opt/lean-tools
COPY --from=elan /elan/ /usr/local/bin/
COPY --from=server /build/server/dist/ /usr/local/bin/
COPY --from=claude /claude /usr/local/bin/
COPY AGENTS.md /app/
COPY directions /app/directions
VOLUME /state
WORKDIR /app
USER 65532:65532
ENTRYPOINT ["ffl-reviewbot"]
