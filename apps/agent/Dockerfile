FROM python:3.15-slim

# Install uv
COPY --from=ghcr.io/astral-sh/uv:0.10.10 /uv /usr/local/bin/uv

WORKDIR /app

# Install dependencies (cached layer — only re-runs when lockfile changes)
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --frozen --no-dev --no-install-project

# Install the project itself
COPY src ./src
RUN uv sync --frozen --no-dev

CMD ["uv", "run", "start"]
