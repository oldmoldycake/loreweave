# Loreweave

**Loreweave** is an open-source, self-hostable web app for building fictional
worlds. Create independent worlds and fill them with interconnected entities —
people, places, events, organizations, magic systems, items, and types you
define yourself. Entities are tied together through typed relationships, so you
can visually navigate the webs of your world: everyone who shares a hometown,
the full network of alliances around one character, and more.

- Worlds and entities with custom types, custom fields, and reusable templates
- Typed relationships with an interactive graph view
- Wiki-links (`[[Entity Name]]`) with automatic backlinks
- A full-window page to write on, with the entities a story links to beside it
- Full-text search across entities
- Tags for cross-cutting organization
- Media uploads with generated thumbnails
- A timeline view with era zoom for dated entities and relationships
- Maps with pins, regions, paths and labels that link to entities or to other maps
- Dates on map features, so borders can change from year to year
- Version history: see how an entity's text changed and who changed it, and go back to an earlier version
- Collaboration: owner/editor/viewer roles and email or link invitations
- Optional OIDC single sign-on alongside (or instead of) password login
- Publish a world read-only to a public link, with per-entity hiding
- Export a world to one file, and import it here or on another server
- A look for every world: a cloth woven from its own entities, and one of four moods for its colors and lettering
- Light and dark, as your system has it or as you choose

> **Latest version:** see [Releases](https://github.com/oldmoldycake/loreweave/releases).

### Custom calendars (v1.5)

Every world reckons time its own way. Define calendars with ordered eras
(the first may count backward, BC-style), uneven months, intercalary
feast days that pause the weekday cycle, stacking leap rules (Gregorian
is exactly +1/4, −1/100, +1/400), and your own weekdays. One calendar is
**active** per world — dates on entities and relationships are entered
and stored in it, and the timeline zooms era/century/decade/year along
its axis. Extra calendars can be anchored to the shared day-axis by an
offset and appear as read-only conversions; **activating** one converts
every stored date through the day-axis in a single transaction. Dates
stay in their month when you add, move or remove others. Edits that would
strand existing dates (deleting a referenced era or month, shrinking a
month below a used day) are refused with a count of the affected dates.
New worlds start on "Simple Reckoning" (12 uniform months of 31 days) —
replace it from world settings.

### Public sharing (v1.8)

Worlds are private by default. Flip **Published** in world settings and
the world gets a read-only public site at `/p/{slug}` — no account
needed — with the entity browser, individual entity pages, the graph,
the timeline, and maps. Turning it back off drops the link immediately.
An entity's page shows its text and markdown fields up to 1,000,000
characters or 5,000 links in all, whichever comes first.

Individual entities can be marked hidden from public, which means
invisible everywhere: not in public lists, search, backlinks,
relationship rows, timeline, maps, or media, and a graph edge is only
drawn when *both* of its endpoints are visible. The public API is a separate
no-auth router with hand-written allowlist schemas rather than reuse of
the private ones, so dev notes, member lists, and invitations have no
path to a public response. Signed-in members browsing the public view
get a banner back to the editor.

An entity's public address is made from its name, and follows the name for
as long as visitors can't see the entity. Once they can, renaming it leaves
the address as it is, so that links to the page keep working. **Update public
address** in the entity's details gives it one that fits the new name.

## Self-host with docker compose

The fastest way to run your own instance. You need
[Docker](https://docs.docker.com/get-docker/) and Docker Compose (bundled
with recent Docker Desktop and Docker Engine installs).

```bash
cp .env.example .env   # defaults work for local use; change secrets otherwise
docker compose up --build
```

> **Change `SECRET_KEY`** in `.env` before exposing the instance to anyone
> but yourself — it's used to sign sessions and other backend crypto, and
> the checked-in default (`dev-only-change-me`) is public.

Set `REDIS_PASSWORD` in `.env` as well, so that only Loreweave can use its job
queue. You can also do that later, or change it: `docker compose up -d` restarts
everything that uses it. Images uploaded during that minute may fail to process;
upload those again.

Once the stack is healthy, open <http://localhost:5173>, register an
account, and create your first world — **the first account registered
becomes the instance admin.**

The interactive API docs are served at <http://localhost:5173/api/docs>
— the SPA and the API are same-origin behind the single `loreweave`
image, so there's no separate backend port to configure.

> **Breaking change:** the two separate images this project used to
> publish were replaced by one `loreweave` image (`app` container serves
> the SPA and the API; the worker runs the same image with a different
> command). The old backend-only host port 8800 is gone — the API is
> same-origin under `/api` on the app's 5173 port.

### Accounts and sign-ups

Admins have an "Admin" page, linked at the top, where they can:

- let anyone create an account, or only people invited to a world
- make a password reset link for someone
- make someone else an admin
- delete an account; its worlds go to the admin who deletes it, to hand on or
  delete

Being an admin doesn't open other people's worlds, but a reset link opens any
account, so only make people admins if you'd trust them with that.
`REGISTRATION_ENABLED=false` in `.env` switches the sign-up form off
altogether, for invited people too.

### Changing a name or email address

Click your name at the top to change it, your email address or your password.
A new address needs your password, and with SMTP set up (`SMTP_*` in `.env`)
it only counts once you open the link sent to it.

If you sign in with SSO, your email address comes from there and can't be
changed here. It also can't on a server that has SSO, no SMTP, and
`REGISTRATION_ENABLED=false`: a first SSO sign-in leads to the account with
that address, so someone could claim another person's.

### Single sign-on

With SSO set up (`OIDC_*` in `.env`), the first SSO sign-in with the address of
an existing account leads into that account, if the provider says it has
verified the address. Worlds and roles stay, but the account then signs in
through SSO only: its password is removed, it is signed out everywhere, and
password reset links and a requested address change stop working. Later
sign-ins with the same SSO account change nothing. If you change `OIDC_ISSUER`
to another provider, everyone's next SSO sign-in is a first one again: into an
existing account it needs an address the new provider has verified, and it ends
all access from before, a new password included.

Someone who wants to use a password as well needs a new one after that first
sign-in, from an admin's reset link or the command below. "Forgot your
password?" doesn't send links to accounts without a password.

### Forgotten passwords

With SMTP set up (`SMTP_*` in `.env`), "Forgot your password?" on the login
page emails a reset link. Without it, an admin can make a link on the Admin
page and pass it on, or you can make one yourself:

```bash
docker compose exec app python -m scripts.reset_password ana@example.com
```

It works once, for an hour. This is also the way back in if it's your own
password you forgot.

### Backups

Three things make up a server: the database, the uploaded images, and `.env`
with your passwords and keys. To save them, in the folder with
`docker-compose.yml`:

```bash
docker compose exec -T postgres pg_dump -U loreweave -Fc loreweave > loreweave.dump
docker compose exec -T storage tar -C /data -cf - . > loreweave-media.tar
cp .env loreweave.env
```

Nobody has to stop working meanwhile. Keep the order, though: an image that's
uploaded between the first two commands is then just one too many, not one
missing. If you changed `POSTGRES_USER` or `POSTGRES_DB` in `.env`, use those
names instead of `loreweave`.

Keep the files on another machine, and keep them private. They hold everyone's
worlds, and `loreweave.env` your passwords. Do this before every upgrade too:
a newer version changes the database, and the older one can't read it after
that.

**To restore on a new server**, get the same version of Loreweave or a newer
one, put the three files in its folder, and run:

```bash
cp loreweave.env .env
docker compose up -d --wait postgres storage
docker compose exec -T postgres pg_restore -U loreweave -d loreweave --exit-on-error < loreweave.dump
docker compose exec -T storage tar -C /data -xf - < loreweave-media.tar
docker compose up -d --build
```

**To go back to a backup on the same server**, its database has to be emptied
first. That throws away everything since the backup, so make another one if
you're not sure:

```bash
docker compose stop app worker
docker compose exec -T postgres dropdb -U loreweave --force loreweave
docker compose exec -T postgres createdb -U loreweave loreweave
docker compose exec -T postgres pg_restore -U loreweave -d loreweave --exit-on-error < loreweave.dump
docker compose exec -T storage tar -C /data -xf - < loreweave-media.tar
docker compose up -d
```

Try restoring once before you need it. For Helm, see the
[chart README](deploy/helm/loreweave/README.md#backups).

### Moving a world

A world's owner can export it at the bottom of its settings: one zip file with
its entities, relationships, calendars, maps and images. "Import world", next
to "New world", makes a new world out of that file, on the same server or
another one, though an older Loreweave can't read the file of a newer one. It's
private, and yours alone. The file has hidden entities and dev notes in it, but
not the world's members, no accounts and no earlier versions of entities, so it
doesn't replace a backup of the server.

A file can be up to 1 GiB, which `WORLD_IMPORT_MAX_BYTES` in `.env` changes. If
there's a reverse proxy in front of Loreweave, that has a limit of its own
(1 MB for nginx, set by `client_max_body_size`).

### Upgrading from MinIO

Before 2.0.0, Loreweave stored media in MinIO, whose images can no longer be
pulled. [VersityGW](https://github.com/versity/versitygw) replaces it.
Existing uploads stay in the old `miniodata` volume and have to be copied
across once, using the MinIO image Docker still has from the old install — so
**don't prune images or volumes before you've done this**.

```bash
# Back up the database first: starting the new version converts it.
docker compose exec -T postgres pg_dump -U loreweave loreweave > loreweave-backup.sql

docker compose down          # with the OLD checkout; keeps the volumes
git pull
docker compose up --build -d

# Start the old MinIO beside the new stack (its credentials: whatever
# MINIO_ROOT_USER / MINIO_ROOT_PASSWORD were in your .env).
docker run -d --name old-minio --pull never --network loreweave_default \
  -v loreweave_miniodata:/data \
  -e MINIO_ROOT_USER=loreweave -e MINIO_ROOT_PASSWORD=loreweave-dev-secret \
  minio/minio:latest server /data

docker compose exec app python -m scripts.copy_media --from-endpoint http://old-minio:9000
docker stop old-minio
```

The copy never deletes anything and can be run again if it's interrupted. Add
`--from-secret-key` if the old password differs from your `S3_SECRET_KEY`.
Once your images show up in the app, `MINIO_ROOT_USER` and
`MINIO_ROOT_PASSWORD` can go from `.env`. For Helm, see the
[chart README](deploy/helm/loreweave/README.md#upgrading-from-minio).

## Container images

Loreweave publishes a single image to the GitHub Container Registry:
**`ghcr.io/oldmoldycake/loreweave`**.

| Tag | What it is | Use it for |
| --- | --- | --- |
| `:latest` | newest stable release | production (simplest) |
| `:X.Y.Z`, `:X.Y`, `:X` | pinned stable release (exact / minor / major) | production, controlled upgrades |
| `:main` | rolling build of the default branch | trying the latest changes |
| `:sha-<short>` | one exact commit | debugging / reproducible pins |

**In production, pin a version from
[Releases](https://github.com/oldmoldycake/loreweave/releases)** or use
`:latest` — don't run `:main`, which moves with every merge. In the Helm
chart, `image.tag` defaults to the chart's `appVersion`, which tracks the
latest release; set it explicitly to pin.

Releases are automated with
[release-please](https://github.com/googleapis/release-please): it reads the
`feat:` / `fix:` Conventional Commits on `main`, opens a **release PR** that
bumps the version and updates `CHANGELOG.md`, and merging that PR tags
`vX.Y.Z`, publishes the stable image tags above, and cuts a GitHub Release.

Every image and library is pinned to an exact version. Once a week
[Dependabot](.github/dependabot.yml) opens pull requests for newer ones.

## Self-host on Kubernetes (Helm)

For a cluster deployment, the Helm chart lives at
[`deploy/helm/loreweave`](deploy/helm/loreweave) in this repository. It
isn't published to a chart registry, so you install straight from a
checkout:

```bash
helm install loreweave deploy/helm/loreweave \
  --set secrets.secretKey="$(openssl rand -hex 32)" \
  --set secrets.storageSecretKey="$(openssl rand -hex 24)" \
  --set postgres.password="$(openssl rand -hex 24)" \
  --set ingress.host=loreweave.example.com \
  --set config.appBaseUrl=https://loreweave.example.com
```

The chart pulls the published image for its version, so there's nothing to
build first.

By default this gives you the whole stack in-cluster: a single-node
PostgreSQL StatefulSet, a single-node VersityGW (S3) StatefulSet for media, Redis
for background jobs, an Alembic migration Job that runs before the app
pods start, and an Ingress with TLS.

For production-grade Postgres, run it outside the chart instead — the
[CloudNativePG](https://cloudnative-pg.io/) operator is a good fit for
HA and backups — and point the chart at it with `postgres.enabled=false`
plus `externalDatabase.url`. External S3-compatible storage works the
same way via `storage.enabled=false` plus the `externalS3.*` values. TLS is
cert-manager friendly out of the box; add your issuer as an Ingress
annotation, e.g.:

```bash
--set ingress.annotations."cert-manager\.io/cluster-issuer"=letsencrypt-prod
```

The full values reference, database/storage options, secrets management,
scaling, and migration behavior are documented in
[`deploy/helm/loreweave/README.md`](deploy/helm/loreweave/README.md).

## Demo world

Populate a richly connected example world (entities of every built-in
type, tags, dev notes, custom relationship types, and a web of dated
relationships) through the running app:

```bash
cd backend
uv run python -m scripts.seed_demo --email you@example.com --password 'your-password'
```

Registers the account if it doesn't exist; defaults target the compose
stack at `localhost:5173`. Then open **Timeline** for five centuries of
dated events, from the world-ending Sundering to a ship lost in fair
weather three centuries later.

## Configuration

Every setting is an environment variable. For docker compose, the
authoritative reference is [`.env.example`](.env.example) — copy it to
`.env` and every option is documented inline. For Helm, the same options
are exposed as chart values in
[`values.yaml`](deploy/helm/loreweave/values.yaml), documented in the
[chart README](deploy/helm/loreweave/README.md).

## Development

Backend (requires [uv](https://docs.astral.sh/uv/)); it needs the compose
`postgres`, `storage` and `redis` services running, the tests only the first two:

```bash
docker compose up -d postgres storage redis
cd backend
uv sync
uv run pytest
uv run alembic upgrade head            # creates or updates the tables
uv run uvicorn app.main:app --reload   # dev server on :8000
```

If you set a `REDIS_PASSWORD` in `.env` for compose, the server and the worker
below need it in their environment too.

Uploaded images and maps stay on "processing" until a worker has gone through
them. It runs next to the server:

```bash
cd backend
uv run arq app.worker.WorkerSettings
```

Frontend (requires Node 26 and pnpm):

```bash
cd frontend
pnpm install
pnpm test
pnpm dev
```

The Vite dev server proxies `/api` to a local backend on port 8000. The
[frontend's own README](frontend/README.md) has more on it. After
changing any backend endpoint, regenerate the typed API client:

```bash
cd frontend
pnpm generate
```

Browser tests (`frontend/e2e/`) click through the real thing: sign up, build
a world, pin it on a map, share it. They need the whole stack running, and make
their own accounts and worlds, which they delete again. Don't point them at an
install you use: on an empty one, the first account they make stays, as its
admin.

```bash
AUTH_RATE_LIMIT_RPM=0 docker compose up -d --build --wait
cd frontend
pnpm exec playwright install chromium   # once
pnpm e2e                                # or: pnpm e2e --ui
```

They use `http://localhost:5173`; set `E2E_BASE_URL` for another address.

The Helm chart has checks of its own, which need `helm`. With
[`kubeconform`](https://github.com/yannh/kubeconform) installed they also hold
what the chart renders against Kubernetes' schemas:

```bash
bash deploy/scripts/chart-checks.sh
```

`.github/workflows/ci.yml` runs the same checks on every pull request:
backend `ruff check` and `pytest`, frontend `oxlint`, `vitest`, the
production build (`tsc -b` + `vite build`), the design rules, the browser
tests, and the chart checks with Helm 3 and 4.

## License

[MIT](LICENSE)
