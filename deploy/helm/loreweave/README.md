# Loreweave Helm chart

Deploys the full Loreweave stack — a single `web` image serving the SPA and
`/api`, the arq `worker` (same image, different command), and (optionally)
in-cluster PostgreSQL, object storage and Redis — to a Kubernetes cluster.

## Quick install

Optional: install user-local `kubectl`/`helm`/`kind` (no sudo):

```bash
bash deploy/scripts/install-k8s-tools.sh
```

By default the chart pulls the release named by its `appVersion` from
`ghcr.io/oldmoldycake/loreweave`; set `image.tag` to use another
[published tag](../../../README.md#container-images). To run your own build
instead, push it to a registry the cluster can pull from, or `kind load
docker-image` it into a local `kind` cluster, and set `image.repository` and
`image.tag` to match. Then install the chart:

```bash
helm install loreweave deploy/helm/loreweave \
  --set secrets.secretKey="$(openssl rand -hex 32)" \
  --set secrets.storageSecretKey="$(openssl rand -hex 24)" \
  --set postgres.password="$(openssl rand -hex 24)" \
  --set ingress.host=loreweave.example.com \
  --set config.appBaseUrl=https://loreweave.example.com
```

`secrets.secretKey`, `secrets.storageSecretKey` (when in-cluster storage is
enabled) and `postgres.password` (when in-cluster Postgres is enabled) are
required — the chart's own `required` guards fail the render with a clear
message if you forget one. Check rollout with
`kubectl get pods -l app.kubernetes.io/instance=loreweave`, then read the
post-install NOTES (`helm get notes loreweave`) for next steps.

## Values reference

Every key lives in `values.yaml`; the defaults below match that file.

| Key | Default | Meaning |
| --- | --- | --- |
| `fullnameOverride` | `""` | Override the computed release name used to prefix all resource names. |
| `image.repository` | `ghcr.io/oldmoldycake/loreweave` | Image repository, shared by the `web` Deployment, `worker` Deployment, and migration Job. |
| `image.tag` | `""` | Image tag; defaults to `.Chart.AppVersion` when empty. |
| `image.pullPolicy` | `IfNotPresent` | Image pull policy. |
| `web.replicas` | `1` | Web Deployment replica count (ignored when `hpa.enabled`). |
| `web.resources` | `{}` | Web container resource requests/limits. |
| `worker.replicas` | `1` | arq worker Deployment replica count. |
| `worker.resources` | `{}` | Worker container resource requests/limits. |
| `hpa.enabled` | `false` | Enable a HorizontalPodAutoscaler for the web Deployment (requires metrics-server). |
| `hpa.minReplicas` | `2` | HPA minimum replicas. |
| `hpa.maxReplicas` | `5` | HPA maximum replicas. |
| `hpa.targetCPUUtilizationPercentage` | `80` | HPA target average CPU utilization. |
| `migrations.runAsJob` | `true` | Run `alembic upgrade head` as a post-install/pre-upgrade Helm hook Job; `false` falls back to the image entrypoint running migrations on every backend pod start. |
| `config.appBaseUrl` | `https://loreweave.example.com` | Public browser-facing base URL. |
| `config.registrationEnabled` | `"true"` | `"false"` switches the sign-up form off for everyone. To let only invited people sign up, leave it on and use the Admin page. |
| `config.logLevel` | `info` | Backend log level. |
| `config.sessionTtlDays` | `"30"` | Session cookie lifetime, in days. |
| `config.cookieSecure` | `"true"` | Marks the session cookie `Secure` (requires HTTPS). |
| `config.invitationTtlDays` | `"7"` | World invitation link lifetime, in days. |
| `config.invitationEmailsPerHour` | `"20"` | Invitations one account can have emailed at once, and then again over each hour; `"0"` disables the limit. |
| `config.mediaMaxBytes` | `"20971520"` | Max upload size the backend accepts (bytes; 20 MiB default). |
| `config.mapMaxBytes` | `"52428800"` | Max world-map image upload size (bytes; 50 MiB default). |
| `config.mapRenderMaxPx` | `"4096"` | Display-rendition cap for world maps (longest side, px); the worker also reads this. |
| `config.mapMaxPx` | `"16384"` | Hard per-side dimension guard for uploaded world-map originals. |
| `config.worldImportMaxBytes` | `"1073741824"` | Max size of a world file being imported (bytes; 1 GiB default). See [Upload size limits](#upload-size-limits). |
| `config.publicRateLimitRpm` | `"240"` | Sustained rate for the main public-API rate limit (requests/min per IP); `"0"` disables the whole limiter. |
| `config.publicRateLimitBurst` | `"40"` | Bucket capacity (burst size) for the main public-API rate limit. |
| `config.publicMediaRateLimitRpm` | `"1200"` | Sustained rate for the separate public-media (thumb/file) rate limit; `"0"` leaves media unlimited. |
| `config.publicMediaRateLimitBurst` | `"200"` | Bucket capacity (burst size) for the public-media rate limit. |
| `config.authRateLimitRpm` | `"30"` | Sustained rate for login and registration (requests/min per IP); `"0"` disables it. |
| `config.authRateLimitBurst` | `"10"` | Bucket capacity (burst size) for the login/registration rate limit. |
| `config.trustedProxyCount` | `"1"` | How many proxies of yours a request passes through, the ingress controller included (see [Rate limiting](#rate-limiting)). |
| `config.smtp.host` | `""` | SMTP host for outbound mail (empty disables email). |
| `config.smtp.port` | `"587"` | SMTP port. |
| `config.smtp.user` | `""` | SMTP username. |
| `config.smtp.from` | `""` | SMTP "from" address. |
| `config.oidc.enabled` | `"false"` | Enable OIDC single sign-on. |
| `config.oidc.issuer` | `""` | OIDC issuer URL. |
| `config.oidc.clientId` | `""` | OIDC client ID. |
| `config.oidc.providerName` | `SSO` | Display name for the OIDC login button. |
| `config.passwordAuthEnabled` | `"true"` | Whether password-based login stays enabled alongside/instead of OIDC. |
| `secrets.existingSecret` | `""` | Name of a Secret you manage instead of letting the chart render one (see Secrets management). |
| `secrets.secretKey` | `""` | Backend `SECRET_KEY`. Required when `existingSecret` is empty. |
| `secrets.storageSecretKey` | `""` | S3 secret key shared by the in-cluster storage server and the backend. Required when `storage.enabled` and `existingSecret` is empty. |
| `secrets.smtpPassword` | `""` | SMTP password. |
| `secrets.oidcClientSecret` | `""` | OIDC client secret. |
| `secrets.redisPassword` | `""` | Redis password. When empty, the in-cluster Redis gets one derived from `secrets.secretKey`, and an external one is used without. |
| `postgres.enabled` | `true` | Deploy in-cluster PostgreSQL as a StatefulSet. |
| `postgres.image` | see `values.yaml` | Postgres image (PostgreSQL 17). |
| `postgres.database` | `loreweave` | Database name. |
| `postgres.username` | `loreweave` | Database user. |
| `postgres.password` | `""` | Database password. Required when `postgres.enabled` and `existingSecret` is empty. |
| `postgres.storage.size` | `5Gi` | PVC size for the Postgres data volume. |
| `postgres.storage.storageClassName` | `""` | StorageClass for the Postgres PVC (empty = cluster default). |
| `postgres.resources` | `{}` | Postgres container resource requests/limits. |
| `externalDatabase.url` | `""` | Full `postgresql+asyncpg://` URL, used when `postgres.enabled=false`. |
| `storage.enabled` | `true` | Deploy in-cluster S3 storage (VersityGW) as a StatefulSet. |
| `storage.image` | see `values.yaml` | VersityGW image. |
| `storage.bucket` | `loreweave-media` | Bucket name for uploaded media; created on startup. |
| `storage.region` | `us-east-1` | Region the server and the S3 client both use. |
| `storage.persistence.size` | `10Gi` | PVC size for the media volume. |
| `storage.persistence.storageClassName` | `""` | StorageClass for the media PVC (empty = cluster default). |
| `storage.resources` | `{}` | Storage container resource requests/limits. |
| `externalS3.endpointUrl` | `""` | S3-compatible endpoint URL, used when `storage.enabled=false`. |
| `externalS3.accessKey` | `""` | External S3 access key. |
| `externalS3.secretKey` | `""` | External S3 secret key. |
| `externalS3.bucket` | `loreweave-media` | External S3 bucket name. |
| `externalS3.region` | `us-east-1` | External S3 region. |
| `redis.enabled` | `true` | Deploy in-cluster Redis as a Deployment (no PVC — see Scaling). |
| `redis.image` | see `values.yaml` | Redis image (Redis 7). |
| `redis.resources` | `{}` | Redis container resource requests/limits. |
| `externalRedis.url` | `""` | `redis://` URL, used when `redis.enabled=false`. Its password can go in `secrets.redisPassword` instead; one in the URL comes first. |
| `ingress.enabled` | `true` | Render an Ingress routing a single `/` path to the `web` service (which serves both the SPA and `/api`). |
| `ingress.className` | `""` | `ingressClassName` on the Ingress (empty = cluster default). |
| `ingress.annotations` | `{}` | Extra Ingress annotations (e.g. `cert-manager.io/cluster-issuer`), merged after the chart's own `proxy-body-size` annotation. |
| `ingress.host` | `loreweave.example.com` | Hostname the Ingress routes. |
| `ingress.maxBodySize` | `"55m"` | `nginx.ingress.kubernetes.io/proxy-body-size` value set on the Ingress, so map/media uploads aren't rejected by the controller's default 1 MiB body limit. |
| `ingress.tls.enabled` | `true` | Request TLS on the Ingress. |
| `ingress.tls.secretName` | `loreweave-tls` | Secret name holding the TLS cert (populated by cert-manager or manually). |

## Database options

By default the chart deploys a single-node PostgreSQL **StatefulSet**
(`postgres.enabled=true`) with one PVC (`postgres.storage.size`,
`postgres.storage.storageClassName`). It's the plain upstream `postgres` image
(PostgreSQL License — FOSS-clean) with no built-in HA, backups, or failover:
fine for a single-node self-host, not what you want for production.

For production-grade HA and backups, run the
[CloudNativePG](https://cloudnative-pg.io/) operator (Apache-2.0) instead:
install the operator, create a `Cluster` resource for Loreweave, then point
the chart at it with:

```bash
--set postgres.enabled=false \
--set externalDatabase.url='postgresql+asyncpg://user:pass@my-cluster-rw.default.svc:5432/loreweave'
```

Any managed Postgres (RDS, Cloud SQL, etc.) works the same way — set
`postgres.enabled=false` and `externalDatabase.url`. In every case the URL
**must** use the `postgresql+asyncpg://` scheme (the backend is an async
SQLAlchemy app); a plain `postgresql://` URL will fail to connect.

## Object storage

By default the chart deploys single-node
**[VersityGW](https://github.com/versity/versitygw)** (`storage.enabled=true`,
Apache-2.0) as a StatefulSet with its own PVC (`storage.persistence.size`). It
serves a plain directory over S3 and creates the bucket on startup. Uploads
are ordinary files under `/data/objects/<bucket>`, so any volume backup is a
usable media backup.

To use any S3-compatible external store instead:

```bash
--set storage.enabled=false \
--set externalS3.endpointUrl=https://s3.us-east-1.amazonaws.com \
--set externalS3.accessKey=AKIA... \
--set externalS3.secretKey=... \
--set externalS3.bucket=my-loreweave-media \
--set externalS3.region=us-east-1
```

### Upgrading from MinIO

Chart versions before 3.0.0 deployed MinIO, whose images can no longer be
pulled. The values were renamed, and the chart refuses to render if it is
given the old ones:

| Old | New |
| --- | --- |
| `minio.*` | `storage.*` (`minio.mcImage` is gone) |
| `minio.storage.*` | `storage.persistence.*` |
| `secrets.minioSecretKey` | `secrets.storageSecretKey` |

With an external S3 store, renaming is all there is to do. A Secret of your own
(`secrets.existingSecret`) needs no changes; its keys are the same as before.

In-cluster media has to be copied once. Keep the running MinIO through the
upgrade, copy from it, then remove it. **Don't restart its pod before that**:
Kubernetes pulls a `:latest` image on every start, and that pull now fails. The
app image must be built from this version or later, since the copy script is
new. For a release named `loreweave`:

```bash
kubectl annotate statefulset/loreweave-minio service/loreweave-minio \
  helm.sh/resource-policy=keep

# Use the SAME secret value as before, under its new name.
helm upgrade loreweave deploy/helm/loreweave -f your-values.yaml

kubectl exec deploy/loreweave-web -- \
  python -m scripts.copy_media --from-endpoint http://loreweave-minio:9000
```

The copy never deletes anything and can be run again if it's interrupted.
Once your images show up in the app, delete the old StatefulSet and Service;
the `data-loreweave-minio-0` PVC stays until you delete it too.

## TLS

The Ingress is cert-manager friendly: add the issuer annotation to
`ingress.annotations` and cert-manager populates `ingress.tls.secretName`
for you.

`config.cookieSecure` defaults to `"true"`, which marks the session cookie
`Secure` — browsers then refuse to send it back over plain HTTP. If you set
`ingress.tls.enabled=false` (or disable the Ingress entirely and serve over
HTTP), also set `config.cookieSecure=false` or logins will silently fail
with no visible error; the installed chart's NOTES print a warning when
this combination is detected.

```bash
--set ingress.annotations."cert-manager\.io/cluster-issuer"=letsencrypt-prod
```

For self-hosters without a real ACME account, here's a standard
self-signed `ClusterIssuer` (pair it with the annotation
`cert-manager.io/cluster-issuer: selfsigned`):

```yaml
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: selfsigned
spec:
  selfSigned: {}
```

(This is what the `deploy/kind/` local-cluster fixtures ship as
`selfsigned-issuer.yaml` for the from-scratch quickstart — not part of this
chart.)

For a real domain, a Let's Encrypt HTTP-01 issuer looks like:

```yaml
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-prod
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: you@example.com
    privateKeySecretRef:
      name: letsencrypt-prod-key
    solvers:
      - http01:
          ingress:
            class: nginx   # match ingress.className
```

## Upload size limits

`ingress.enabled` renders an Ingress routing a single `/` path straight to the
`web` Service — but ingress-nginx (and most other controllers) default to a
**1 MB** request body limit, well under both `config.mediaMaxBytes` (20 MiB
default) and `config.mapMaxBytes` (50 MiB default, the larger of the two).
Without an override, any map or media upload past 1 MB would get a generic
413 from the ingress controller before it ever reaches the app. The chart
sets the ingress-nginx `proxy-body-size` annotation from `ingress.maxBodySize`
(default `55m`, comfortably above the map cap plus headroom for multipart
overhead) automatically — override it if you raise `config.mapMaxBytes`:

```bash
--set ingress.maxBodySize=110m
```

If you're not on ingress-nginx, `ingress.maxBodySize` has no effect; set the
equivalent knob for your controller via `ingress.annotations` instead — e.g.
Traefik's `traefik.ingress.kubernetes.io/router.middlewares` wired to a
`buffering` middleware.

Importing a world (`config.worldImportMaxBytes`, 1 GiB by default) can take far
larger files than that. The Ingress default isn't raised to match, because the
controller stores a request before the app can refuse it, and that would let
anyone send it gigabytes. If you have a large world to import, raise
`ingress.maxBodySize` for as long as it takes, or go around the Ingress and
import it at <http://localhost:5173>:

```bash
kubectl port-forward service/loreweave-web 5173:8000
```

## Rate limiting

The app limits requests per visitor IP address (per /64 network for IPv6). It
takes that address from `X-Forwarded-For`, where each proxy appends the address
it was called from. Only the last `config.trustedProxyCount` entries are
believed; anything before them came from the caller and could be forged.

The default of `1` fits a single ingress controller. With more proxies that
each add an entry, such as a CDN or a load balancer in front of the ingress,
raise it to match:

- **Too low**, and everyone behind the outer proxy shares one bucket, so
  visitors see "Too many requests" when they shouldn't.
- **Too high**, and a caller can forge their address to dodge the limits,
  including the one on password guessing.

ingress-nginx replaces the header by default instead of appending to it, so
there `1` is right whatever sits in front. To see real visitor addresses
behind a CDN, configure the controller itself (`use-forwarded-headers` and
`proxy-real-ip-cidr`).

There are two independent per-IP buckets for public pages, both keyed that way:
the main one for `/api/public/*` (`PUBLIC_RATE_LIMIT_RPM`,
`PUBLIC_RATE_LIMIT_BURST`), and a separate, larger one just for the media
sub-surface — thumbnail/file streaming — so a browse page's burst of `<img>`
requests can't 429 the rest of the public API (`PUBLIC_MEDIA_RATE_LIMIT_RPM`,
`PUBLIC_MEDIA_RATE_LIMIT_BURST`).

A third bucket throttles signing up, logging in, changing an email address,
changing or resetting a password and deleting an account
(`AUTH_RATE_LIMIT_RPM`, `AUTH_RATE_LIMIT_BURST`). This bucket is also
per-replica like the others — a horizontally scaled backend allows
`replicas × burst` attempts, not the configured burst total (see
`app/core/ratelimit.py`).

Invitation emails are counted per account instead of per IP
(`INVITATION_EMAILS_PER_HOUR`), by each replica for itself as well. Only
invitations that are emailed count, so without SMTP there is no limit.

## Secrets management

By default the chart renders its own Secret from `secrets.*` /
`postgres.password` values. To manage the Secret yourself instead (e.g.
via External Secrets Operator, SOPS, or a manual `kubectl create secret`),
set `secrets.existingSecret` to its name and the chart renders no Secret
of its own. The Secret must contain these keys:

- `SECRET_KEY` — always required.
- `DATABASE_URL` — always required (full `postgresql+asyncpg://` URL).
- `S3_ACCESS_KEY` / `S3_SECRET_KEY` — always required.
- `SMTP_PASSWORD` — required if SMTP is configured, otherwise can be empty.
- `OIDC_CLIENT_SECRET` — required if OIDC is enabled, otherwise can be empty.
- `POSTGRES_PASSWORD` — only required when `postgres.enabled=true` (the
  in-cluster StatefulSet reads it back out of the same Secret).
- `REDIS_PASSWORD` — optional, but recommended: without it the in-cluster Redis
  has no password. With `redis.enabled=false` it's the password of your external
  Redis; leave it out if that has none, or has it in `externalRedis.url`.

To add or change the password of the in-cluster Redis, put it in your Secret,
called `my-secret` here. (If another tool writes that Secret, add it there.)
Pods read the Secret when they start, so restart all that use it together. For a
release named `loreweave`:

```bash
kubectl patch secret my-secret --type=merge \
  -p "{\"stringData\": {\"REDIS_PASSWORD\": \"$(openssl rand -hex 24)\"}}"
kubectl rollout restart deployment -l app.kubernetes.io/instance=loreweave
```

With an external Redis, patch in its own password instead; the restart is the
same.

Images uploaded during that minute may fail to process; upload those again. With
the chart's own Secret, `helm upgrade` does the restart for you.

## Backups

Three things make up a server: the database, the uploaded images, and your
values file with the secrets in it. With the in-cluster database and storage,
for a release named `loreweave`:

```bash
kubectl exec loreweave-postgres-0 -- pg_dump -U loreweave -Fc loreweave > loreweave.dump
kubectl exec loreweave-storage-0 -- tar -C /data -cf - . > loreweave-media.tar
```

Keep that order: an image that's uploaded in between is then just one too many,
not one missing. Do this before every upgrade too. An external database or S3
store needs a backup of its own.

To restore, install the same version or a newer one with the same values, then
replace what's in it:

```bash
# Stops the app.
helm upgrade loreweave deploy/helm/loreweave -f your-values.yaml \
  --set hpa.enabled=false --set web.replicas=0 --set worker.replicas=0

kubectl exec loreweave-postgres-0 -- dropdb -U loreweave --force loreweave
kubectl exec loreweave-postgres-0 -- createdb -U loreweave loreweave
kubectl exec -i loreweave-postgres-0 -- pg_restore -U loreweave -d loreweave --exit-on-error < loreweave.dump
kubectl exec -i loreweave-storage-0 -- tar -C /data -xf - < loreweave-media.tar

# Brings the restored database up to date, and starts the app again.
helm upgrade loreweave deploy/helm/loreweave -f your-values.yaml
```

To move a single world instead, export and import it in the app.

## Forgotten passwords

With `config.smtp` set up, "Forgot your password?" on the login page emails a
reset link. Without it, an admin can make a link on the Admin page and pass it
on, or you can make one yourself:

```bash
kubectl exec deploy/loreweave-web -- \
  python -m scripts.reset_password ana@example.com
```

It works once, for an hour.

## Scaling

The `web` Deployment can autoscale on CPU via `hpa.enabled=true` (needs
metrics-server in the cluster); tune `hpa.minReplicas`, `hpa.maxReplicas`
and `hpa.targetCPUUtilizationPercentage`. When `hpa.enabled`, the chart
omits `replicas` from the `web` Deployment spec so the HPA owns it.

The arq worker scales independently via `worker.replicas` — it has no HTTP
probes (it's a queue-consuming process, not a server); a crashed worker
pod just restarts under the normal Deployment restart policy.

## Migrations

Alembic migrations run as a Helm hook Job (`migrate-job.yaml`,
`helm.sh/hook: post-install,pre-upgrade`) so schema upgrades happen exactly
once per install/upgrade, before application pods can race each other
against the database. The `web` and `worker` Deployments get
`RUN_MIGRATIONS: "0"` so their entrypoints skip migrations and defer to the
Job.

Set `migrations.runAsJob=false` to fall back to the old behavior instead —
the entrypoint runs `alembic upgrade head` on every `web` pod start. This
is simpler for a single-replica `web` Deployment but is not safe with
multiple `web` replicas racing to migrate concurrently.
