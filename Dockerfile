# syntax=docker/dockerfile:1.29.0
# builder で作った .venv を runner にそのまま COPY するので、両 stage の Python を同じ版にする
ARG PYTHON_VERSION=3.14

FROM node:26.14.0-bookworm-slim AS web

# web/pnpm-lock.yaml は pnpm 自体を検証しないので、配布物を sha256 で固定する。
# バージョンと sha256 は Renovate (renovate.json の regex manager) が更新し、node の image の tag とともに
# mise.lock と揃っているかを mise run check-docker-pins が検査する。
# ADD は arch ごとに URL と sha256 が違うので両方を置き、ビルドする arch の方を PATH に足す
# (arch で選んだ stage から COPY する形は、hadolint が FROM・COPY --from の変数を検査できず失敗する)。
# pnpm の配布物は、実行ファイルと、同じディレクトリに置く dist/ からなるので、ディレクトリごと置く。
ADD --unpack=true --checksum=sha256:1b27412c9d86763b5722a6e563c34f894e9ddcfa8f613d8778a476633b4e4402 \
    https://github.com/pnpm/pnpm/releases/download/v12.26.0/pnpm-linux-x64.tar.gz /opt/pnpm-amd64/
ADD --unpack=true --checksum=sha256:321767eb7939c3d09577fed77d1c0c1b0802b690000f301382ea0b9297e01c2e \
    https://github.com/pnpm/pnpm/releases/download/v12.26.0/pnpm-linux-arm64.tar.gz /opt/pnpm-arm64/
ARG TARGETARCH
ENV PATH=/opt/pnpm-${TARGETARCH}:${PATH} \
    ASTRO_TELEMETRY_DISABLED=1

WORKDIR /app/web
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
# astro build は API の型 (src/api/schema.d.ts) を読まないので、生成しない。
COPY web/ ./
RUN pnpm run build

FROM ghcr.io/astral-sh/uv:python${PYTHON_VERSION}-bookworm-slim AS builder

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy

WORKDIR /app
COPY api/pyproject.toml api/uv.lock ./
RUN uv sync --locked --no-dev

FROM python:${PYTHON_VERSION}-slim-bookworm AS runner

LABEL org.opencontainers.image.source="https://github.com/msageha/daikin-air-purifier-MCK706A-W" \
      org.opencontainers.image.licenses="MIT"

RUN useradd --create-home --uid 10001 appuser

WORKDIR /app
COPY --from=builder /app/.venv /app/.venv
COPY api/src /app/src
COPY --from=web /app/web/dist/ /app/src/api/static/

ENV PATH="/app/.venv/bin:${PATH}" \
    PYTHONPATH=/app/src \
    PYTHONUNBUFFERED=1

USER 10001
EXPOSE 8000

# DAIKIN_HOST (必須) はイメージに含めず、実行時に環境変数で渡す。
# 本体への通信の直列化と読み取りの共有はプロセスの中でしか効かないので、
# uvicorn が WEB_CONCURRENCY から worker を増やさないよう 1 に固定する。
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
