# Where Lean runs. Toolchains and projects are mounted, so the image holds only the tools.
#
# Wolfi, because code anybody may have written runs here: it carries few packages and rebuilds them
# as fixes appear. Only the base is pinned, since Wolfi does not keep old versions of its packages;
# rebuild without the cache to take the fixes.
# hadolint global ignore=DL3018
ARG WOLFI=cgr.dev/chainguard/wolfi-base:latest@sha256:0832f44406b8c9adac5783a829e2cae1daa7a7f32f56e61135f13151995385fc

FROM ${WOLFI} AS python
RUN apk add --no-cache python-3.13 uv
ENV UV_PROJECT_ENVIRONMENT=/opt/lean-lsp-mcp \
  UV_PYTHON_DOWNLOADS=never \
  UV_COMPILE_BYTECODE=1
WORKDIR /build
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-cache

FROM ${WOLFI}
# `lake` calls curl and git, and the tools of lean-lsp-mcp call ripgrep.
RUN apk add --no-cache \
  bash \
  coreutils \
  curl \
  elan \
  git \
  just \
  python-3.13 \
  ripgrep \
  socat \
  tzdata
# elan acts as the program it is called as, and the language server of Lean needs a time zone.
RUN ln -s elan /usr/bin/lake \
  && ln -s elan /usr/bin/lean \
  && ln -s /usr/share/zoneinfo/UTC /etc/localtime
COPY --from=python /opt/lean-lsp-mcp /opt/lean-lsp-mcp
COPY lean-tools ask-lean-tools /usr/local/bin/
ENV ELAN_HOME=/elan \
  PATH=/opt/lean-lsp-mcp/bin:/usr/local/bin:/usr/bin:/bin
WORKDIR /work
USER 65532:65532
# Serves the Lean tools, one process per connection. Builds run `lake` instead.
CMD ["socat", "UNIX-LISTEN:/socket/lean,fork", "EXEC:lean-tools"]
