# Build Prompt — “Loreweave”, a self-hosted collaborative worldbuilding platform

> **How to use this prompt:** Paste it into Claude Code. It’s written to build the project **incrementally in versioned sprints (v0.1 → v1.5)**, where each sprint is an independently runnable checkpoint. Work one sprint at a time: plan it, get approval, build it, verify the Definition of Done, then move on. “Loreweave” is a working name — rename freely.

---

## Your role & how we’ll work

You are a senior full-stack architect and engineer. We are building the app described below **one sprint at a time**. For **each sprint**:

1. First present a short **plan** for that sprint (schema changes, endpoints, components, decisions). Ask clarifying questions if anything is ambiguous — don’t guess.
2. Wait for my approval.
3. Implement it, keeping the app **runnable** and committing in logical chunks.
4. Confirm the sprint’s **Definition of Done** is met before we advance.

Before Sprint v0.1, propose the overall architecture and repo layout, then begin.

---

## Product vision

Loreweave is an **open-source, self-hostable web app for building fictional worlds**. A user creates multiple independent **worlds** and fills each with interconnected entities — people, places, events, organizations, magic/power systems, items, and custom types they define. The heart of the app is a **relationship graph**: entities are tied together through typed, described connections (“born in”, “parent of”, “rival of”, “member of”, “mutual”), so the user can open up and visually navigate the **“webs of things”** — e.g. everyone sharing a hometown, or the full network of alliances around one character. Worlds are private by default but can be shared so people build them together.

---

## Tech stack (required)

- **Frontend:** React + TypeScript + Vite, TanStack Query, React Router, Tailwind CSS (you may add a headless component lib — recommend one), a markdown editor with `[[wiki-link]]` autocomplete, **Cytoscape.js** (`react-cytoscapejs`, `fcose` layout) for the graph.
- **Backend:** Python + **FastAPI**, **SQLAlchemy 2.0** (async), **Alembic**, **Pydantic v2**. **Argon2** password hashing; **Authlib** for optional OIDC.
- **Database:** **PostgreSQL** (full-text search via `tsvector`).
- **Object storage:** **MinIO** (S3-compatible), swappable for external S3.
- **Async jobs (if needed):** FastAPI background tasks, or `arq`/Redis for thumbnails & reindexing — recommend one.
- **API:** REST with OpenAPI (FastAPI auto-docs).

---

## Cross-cutting principles (apply to every sprint)

- **Per-world authorization from day one.** Every world-scoped endpoint checks the caller’s access to that specific world. Full role enforcement (owner/editor/viewer) lands in v0.5, but the authorization seam and world-ownership checks exist from v0.1 — don’t retrofit security later.
- **Strict per-world data isolation.**
- **Self-hostable & FOSS-first** — no dependencies that break free self-hosting; sane defaults; 12-factor config via env vars; documented `.env.example`.
- **Great DX** — one-command local startup (docker-compose), typed end-to-end, clear README.
- **Tested where it matters** — meaningful tests for the tricky logic (relationships, permissions, calendars). pytest (backend), vitest/RTL (frontend), optional Playwright e2e.
- **Leave clean seams** for the deferred features (see Non-goals).

---

# The sprint plan (v0.1 → v1.5)

Each sprint is a shippable checkpoint. Ship dates are for a solo builder working several focused hours a day.

## v0.1 — Walking skeleton
**Goal:** Prove the full stack runs end to end.
**Scope:**
- Monorepo layout; Dockerfiles (multi-stage, non-root); `docker-compose.yml` (postgres, minio + bucket-init, backend, frontend, optional redis); `.env.example`; one-command up.
- FastAPI + async SQLAlchemy + Alembic wired; health/readiness endpoints; structured logging.
- **Local auth:** register, login, logout, current-user (Argon2; JWT or secure cookie sessions — recommend). Leave an OIDC seam.
- `users` + `worlds` tables. Create world, list my worlds, open a world dashboard. Per-world authorization seam in place (owner-only for now).
- React app scaffolding (Vite/TS/Tailwind/Query/Router): login & register screens, world list, empty world dashboard.

**Definition of done:** `docker compose up` → register → log in → create a world → see it listed. Migrations apply cleanly; test harness runs.

## v0.2 — Entities, tags, notes & search
**Goal:** Fill worlds with content.
**Scope:**
- Seed **built-in entity types** (Person, Place, Event, Organization, Magic/Power System, Item — suggest others) each with a sensible starter field set.
- **Entity CRUD:** name, slug, short summary, **markdown body**, timestamps. Entity browser (list + filter by type), entity detail view with rendered markdown.
- **Dev notes / annotations:** a private, out-of-world notes field on each entity (visible to editors, clearly flagged as non-canon) so builders can track “still figuring this out” without polluting the world.
- **Tagging system:** user-defined per-world tags (e.g. `#dead`, `#incomplete`, `#magic-user`), attachable to entities, filterable.
- **Full-text search** (Postgres `tsvector`) across name/summary/body, scoped to the world, ranked; search vector maintained on write.

**Definition of done:** create people/places/etc., tag them, jot private notes, and search/filter within a world.

## v0.3 — Relationships & the graph
**Goal:** Build and explore the web.
**Scope:**
- **Relationship types** (seeded defaults + world-custom): forward + inverse labels, `is_directional`, `is_symmetric`.
- **Relationships:** source/target entity, type, in-world date range (simple dates for now — see v1.5 for full calendars), markdown note, optional weight & tags. **Symmetric types** (sibling/mutual/ally) read correctly from both endpoints **without duplicate rows** — make this design explicit.
- Relationship UI on entity detail: add/edit/remove, grouped by type, correct from both directions.
- **Graph endpoint:** `GET /worlds/{id}/graph?root={entityId}&depth={n}&types=...` → nodes + edges shaped for Cytoscape, with node caps and expand-on-demand.
- **Cytoscape graph view:** `fcose` layout, **expand-on-click**, filter by entity/relationship type, nodes styled by type, edges labeled by relationship, click-to-navigate.

**Definition of done:** connect entities; answer “everyone `born in` Place Z”; open a character and expand their web visually.

## v0.4 — Extensibility, templates, batch ops & wiki-links
**Goal:** Power-user worldbuilding.
**Scope:**
- **Custom entity types** per world (name/icon/color).
- **Custom fields** on any type: `text`, `long text / markdown`, `number`, `boolean`, `date`, `single-select`, `multi-select`, `reference` (to another entity). Use the recommended storage design (normalized field-definitions + JSONB values, or EAV — you chose in the architecture step) with validation.
- **Templates:** duplicate an entity or an entity type as a starting point; optional default-field presets per type.
- **Batch operations:** multi-select entities → bulk tag/untag, bulk-set a field, bulk-add a relationship (e.g. tag everyone from the same town in one action).
- **Wiki-links:** `[[Entity Name]]` and `[[Entity Name|display]]` in markdown, resolved within the world, rendered as live links; unresolved links offer to create the entity. **Automatic backlinks** (“Referenced by”) maintained as a derived layer, **separate** from explicit relationships.

**Definition of done:** define a custom type with custom fields, clone a template, bulk-tag a group, cross-link entities in prose and see backlinks populate.

## v0.5 — Media & collaboration
**Goal:** Make it visual and multiplayer.
**Scope:**
- **Media uploads** (images + maps) to MinIO: validate type/size, generate **thumbnails** (Pillow), strip EXIF, serve via authenticated/pre-signed URLs (respecting permissions). Attach to entities with roles (`portrait`/`map`/`gallery`) + ordering.
- **Collaboration:** enforce per-world roles **owner / editor / viewer** across all endpoints. **Invitations** by email (tokenized, expiring links); handle existing-user and new-user (sign-up-then-join) flows. Member-management UI.
- **Optional OIDC/SSO** enablement via config (Authlib) — password-only, SSO-only, and both should all be valid.

**Definition of done:** upload portraits/maps; invite a second account as editor; they join and build alongside you under correct permissions.

## v1.0 — Timeline, release hardening & polish → first full release
**Goal:** A complete, deployable 1.0.
**Scope:**
- **Timeline:** Events carry **simple Earth-like year/month/day** dates; a timeline view orders events with zoom/era grouping; optionally overlay dated relationships. (Full custom calendars come in v1.5 — design date handling so it can be swapped to calendar-aware later.)
- **Deployment hardening — Helm chart / k8s:** deployments/services for backend & frontend; **Postgres** in-cluster (recommend **CloudNativePG** operator or a StatefulSet — note licensing so it stays FOSS-friendly) that’s easily pointed at **external/managed Postgres**; **MinIO** in-cluster, swappable for external S3; Alembic migrations as a Job/initContainer; **Ingress + TLS** (cert-manager-friendly); ConfigMaps/Secrets; PVCs; health/readiness probes; optional HPA; everything configurable via `values.yaml`.
- **CI:** GitHub Actions — lint, tests, build images.
- **Polish:** UX pass, empty states, error handling, a seed/demo world, and a solid README a newcomer can self-host from.

**Definition of done:** deploy to a k8s cluster via Helm with TLS; a newcomer self-hosts from the README; timeline works with dates.

## v1.5 — Full custom calendars
**Goal:** Non-Earth time.
**Scope:**
- **Custom calendar definitions** per world: named **eras**, **months** with per-month day counts, **weekday** names, **epoch/year-zero**, and **leap rules** (e.g. “every N years, month M gains D days”), intercalary days, and multiple calendars.
- **Absolute-day-index conversion** — convert an in-world date `(era, year, month, day)` ↔ an absolute index for sorting/comparison; robust against leap/intercalary/era edge cases; **well-tested**. This is the hardest piece — call out your approach explicitly.
- Retrofit date fields, relationship dates, and the timeline to be **calendar-aware**, with a migration path from the v1.0 simple dates.

**Definition of done:** define a bespoke calendar; place events/relationships on it; the timeline orders correctly across eras and leap rules.

## Future (leave clean seams, don’t build yet)
- **AI-assisted generation** (bring-your-own-key).
- **Version history / audit trail / revisions.**

---

## Implementation notes for the hard parts

Cross-referenced to the sprint where each lands:

- **Symmetric vs directional relationships (v0.3):** store once; resolve labels/direction per endpoint; symmetric types (mutual/sibling/ally) must not require duplicate rows.
- **Extensible custom-field storage (v0.4):** recommend normalized field-definitions + JSONB values vs EAV; weigh query-ability, validation, and indexing; state your choice in the architecture step.
- **Wiki-link parsing + backlinks (v0.4):** parse `[[ ]]` (with aliases), resolve within world, maintain a derived mentions/backlinks layer distinct from explicit relationships, handle unresolved links.
- **Media pipeline (v0.5):** upload → validate → thumbnail (Pillow) → EXIF strip → permissioned pre-signed serving.
- **Full-text search (v0.2):** `tsvector` across name/summary/body, world-scoped, ranked, maintained on write.
- **Custom-calendar conversion (v1.5):** the absolute-day-index engine and its edge cases (leap rules, intercalary days, multiple eras).
- **Per-world authorization (all sprints):** every world-scoped call authorizes against the caller’s role for that world.

---

## What I want from you right now

Start by proposing the **overall architecture and repo layout**, confirming the **custom-field storage** and **session/auth** approaches you recommend, and asking any clarifying questions. Then present the **v0.1 plan** for approval. We’ll build sprint by sprint from there.
