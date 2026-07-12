# Loreweave

**Loreweave** is an open-source, self-hostable web app for building fictional
worlds. Create independent worlds and fill them with interconnected entities —
people, places, events, organizations, magic systems, items, and types you
define yourself. Entities are tied together through typed relationships, so you
can visually navigate the webs of your world: everyone who shares a hometown,
the full network of alliances around one character, and more.

> **Status:** v0.5 — media uploads with thumbnails, real multi-user collaboration (roles & invitations), and optional OIDC SSO.

## Quickstart (docker compose)

```bash
cp .env.example .env   # defaults work for local use; change secrets otherwise
docker compose up --build
```

Then open <http://localhost:5173>, register an account (the first account
becomes the instance admin), and create your first world.

## Stack

- **Frontend:** React + TypeScript + Vite, TanStack Query, React Router, Tailwind CSS
- **Backend:** Python + FastAPI, SQLAlchemy 2.0 (async), Alembic, Pydantic v2
- **Database:** PostgreSQL · **Object storage:** MinIO (S3-compatible)

The interactive API docs are served at <http://localhost:8800/api/docs>
(port configurable via `BACKEND_PORT`).

## Development

Backend tests need the compose `postgres` service running
(`docker compose up -d postgres`). Backend (requires
[uv](https://docs.astral.sh/uv/)):

```bash
cd backend
uv sync
uv run pytest
uv run uvicorn app.main:app --reload   # dev server on :8000
```

Frontend (requires Node 20+ and pnpm):

```bash
cd frontend
pnpm install
pnpm test
pnpm dev
```

The Vite dev server proxies `/api` to a local backend on port 8000. After
changing backend endpoints, regenerate the typed API client with
`pnpm generate`.

### Demo data

Populate a richly connected example world (entities, tags, dated
relationships, custom relationship types) through the running app:

```bash
cd backend
uv run python -m scripts.seed_demo --email you@example.com --password 'your-password'
```

Registers the account if it doesn't exist; defaults target the compose
stack at `localhost:5173`.

See `.env.example` for all configuration options.

## License

[MIT](LICENSE)
