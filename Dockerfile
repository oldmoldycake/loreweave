# syntax=docker/dockerfile:1

# ---- Stage 1: build the SPA ----
FROM node:22-alpine AS frontend
RUN corepack enable
WORKDIR /app
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ ./
RUN pnpm build            # -> /app/dist

# ---- Stage 2: build backend dependencies ----
FROM python:3.12-slim AS backend-build
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev
COPY backend/ ./

# ---- Stage 3: final runtime ----
FROM python:3.12-slim
RUN useradd --create-home --uid 1000 loreweave
WORKDIR /app
COPY --from=backend-build --chown=loreweave:loreweave /app /app
# Bake the SPA where app.main looks for it (app/static == /app/app/static).
COPY --from=frontend --chown=loreweave:loreweave /app/dist /app/app/static
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1
USER loreweave
EXPOSE 8000
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
