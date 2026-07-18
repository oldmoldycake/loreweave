# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Loreweave is a self-hostable worldbuilding app: worlds contain typed entities connected by typed relationships. Monorepo with `backend/` (FastAPI) and `frontend/` (React + Vite), orchestrated by `docker-compose.yml` (postgres, minio, redis, backend, worker, frontend).

## Commands

### Backend (`cd backend`, requires uv)

```bash
docker compose up -d postgres        # tests need the compose postgres service
uv sync
uv run pytest                        # excludes worker tests by default
uv run pytest tests/test_entities.py -k test_name   # single test
uv run pytest -m worker              # arq worker tests; needs `docker compose up -d redis`
uv run ruff check . && uv run ruff format .
uv run uvicorn app.main:app --reload # dev server on :8000
uv run alembic revision --autogenerate -m "..."     # new migration
uv run python -m scripts.seed_demo --email you@example.com --password '...'  # demo world
```

Tests recreate a `loreweave_test` database at alembic head once per session and truncate all tables after each test. Set `LOREWEAVE_TEST_DB_URL` to avoid DB-name collisions across parallel checkouts.

### Frontend (`cd frontend`, requires Node 20+ and pnpm)

```bash
pnpm install
pnpm dev                             # Vite on :5173, proxies /api → localhost:8000
pnpm test                            # vitest run
pnpm test src/features/entities/BatchBar.test.tsx   # single file
pnpm lint                            # oxlint
pnpm build                           # tsc -b + vite build
pnpm generate                        # regenerate typed API client — run after ANY backend endpoint change
```

### Full stack

`docker compose up --build` (config via `cp .env.example .env`) — frontend at :5173, backend published at :8800 (host) → 8000 (container). Note the port split: compose exposes the API on **8800**, but local dev (`uvicorn --reload` + Vite proxy) uses **8000**. Migrations run in the backend container's entrypoint; the worker skips them (`RUN_MIGRATIONS=0`). The first account registered on a fresh instance becomes the instance admin.

CI (`.github/workflows/ci.yml`) runs backend `ruff check` + `pytest` and frontend `oxlint` + `vitest` + production build on every PR. A Helm chart for Kubernetes deploys lives at `deploy/helm/loreweave` (documented in its own README), with kind configs and release-check scripts under `deploy/`.

## Architecture

### Backend layering

`app/api/` (thin routers) → `app/services/` (business logic) → `app/models/` (SQLAlchemy 2.0 async) with `app/schemas/` (Pydantic v2) at the boundary. Cross-cutting dependencies live in `app/deps.py`.

- **Auth**: opaque session token in the `loreweave_session` cookie, sessions stored in the DB (`app/services/auth.py`). Starlette's `SessionMiddleware` is used ONLY for the OIDC login handshake (state/nonce), never for app auth.
- **Authorization**: every world-scoped endpoint depends on `require_world_access(min_role)` from `deps.py`. Roles order viewer < editor < owner. Non-members get **404** (world existence is private), insufficient role gets **403**. Follow this pattern for new world-scoped routes.
- **CSRF**: a middleware in `app/main.py` rejects mutating requests without an `X-Requested-With` header. The frontend client sets it globally (`src/api/client.ts`); backend tests use the `CSRF_HEADER` from `conftest.py`.
- **OpenAPI operation IDs are route function names** (`generate_unique_id_function` in `main.py`), and they become the generated client's method names — route function names must stay globally unique across all routers.
- **Custom fields**: per-world `field_definitions` with entity values in a JSONB column, validated in services — not new DB columns.
- **Wikilinks**: `[[Entity Name]]` in entity bodies is parsed by `app/services/wikilinks.py` into the `entity_mentions` table (`rebuild_mentions` on save; caller owns the commit).
- **Custom calendars**: two conversion engines that must stay in lockstep — `app/services/calendars.py` (pure integer math, closed-form, never O(years)) and its TS twin `frontend/src/features/calendars/engine.ts`. Both are pinned by shared golden fixtures: `backend/tests/fixtures/calendar_golden.json` is mirrored byte-faithfully in `frontend/src/features/calendars/engine.golden.ts` — change engine behavior and both fixture copies in the same commit. `app/services/dates.py` owns stored-date validation/ordering and the 1-based (stored) ↔ 0-based (engine positions) conversion; `calendar_store.py` bridges ORM ↔ engine. Migrations never import app code, so the default "Simple Reckoning" calendar is defined twice: in `calendar_store.py` and inlined in the migration.
- **Background jobs**: arq over Redis. Enqueueing goes through the `get_enqueuer` seam in `app/services/jobs.py` — tests override it via the `jobs_recording_client` fixture instead of needing Redis. `app/worker.py` (thumbnail rendering) treats failures as terminal: any exception lands as `thumb_status='failed'` in a fresh commit, never retried.

### Backend test fixtures (`tests/conftest.py`)

`client` (registered CSRF header, in-process httpx ASGI transport), `world` (Ana's account + one world), `bob` (second client with its own cookie jar for multi-user tests), `grant_role` (direct-SQL membership grant — don't call the invitations API to set up membership in unrelated tests).

### Frontend

- Feature folders under `src/features/` (auth, entities, relationships, graph, media, ...); tests co-located as `*.test.tsx` next to sources. Shared primitives in `src/components/ui.tsx`.
- **`src/api/generated/` is machine-generated** (@hey-api/openapi-ts + TanStack Query) — never hand-edit; run `pnpm generate` instead. The spec is exported from the live backend code by `backend/scripts/export_openapi.py`.
- Data fetching uses TanStack Query with the generated `@tanstack` option helpers; routing is React Router; styling is Tailwind CSS v4 (config lives in CSS, `src/index.css`) with a first-class dark theme.
- Graph view is a custom SVG + d3-force canvas (`features/graph/`); the entity editor is CodeMirror 6 with markdown + wikilink support.

### Project docs

Implementation plans for each release live in `docs/superpowers/plans/` — check the current version's plan for in-flight design decisions.
