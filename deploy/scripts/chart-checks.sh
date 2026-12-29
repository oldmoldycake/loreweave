#!/usr/bin/env bash
# Chart contract checks: helm lint, assertions on the rendered manifests, and
# (with kubeconform installed) those manifests against Kubernetes' own schemas.
set -euo pipefail
CHART="$(cd "$(dirname "$0")/../helm/loreweave" && pwd)"
KIND_VALUES="$(cd "$(dirname "$0")/../kind" && pwd)/values-kind.yaml"
COMPOSE="$(cd "$(dirname "$0")/../.." && pwd)/docker-compose.yml"
KUBERNETES_VERSIONS=(1.31.0 1.38.0)
fail() { echo "FAIL: $1" >&2; exit 1; }
# has|lacks <manifests> <text> <what it's about>. Not `echo | grep -q`: grep
# stops reading at the first match, and with pipefail that's now and then a
# failure of echo.
has() { grep -q -- "$2" <<<"$1" || fail "$3"; }
lacks() { ! grep -q -- "$2" <<<"$1" || fail "$3"; }

SETS=(--set secrets.secretKey=x --set secrets.storageSecretKey=x --set postgres.password=x)
LINT="$(helm lint "$CHART" "${SETS[@]}" 2>&1)" || fail "helm lint
$LINT"

DEFAULT="$(helm template rel "$CHART" "${SETS[@]}")"
has "$DEFAULT" 'path: /api/readyz'            "backend readiness probe"
has "$DEFAULT" 'path: /api/healthz'           "backend liveness probe"
has "$DEFAULT" 'RUN_MIGRATIONS: "0"'          "migrations disabled on backend (Job owns them)"
has "$DEFAULT" 'kind: StatefulSet'            "in-cluster postgres statefulset"
has "$DEFAULT" 'helm.sh/hook: post-install,pre-upgrade' "migration job hook"
has "$DEFAULT" 'alembic'                      "migration job runs alembic"
has "$DEFAULT" 'kind: Ingress'                "ingress rendered by default"
has "$DEFAULT" 'secretName: loreweave-tls'    "ingress TLS secret"
has "$DEFAULT" 'name: rel-loreweave-web'      "web service/deployment named -web"
has "$DEFAULT" 'TRUSTED_PROXY_COUNT: "1"'     "login limit must not trust forged addresses"
has "$DEFAULT" 'proxy-body-size'              "ingress body-size for map uploads"
lacks "$DEFAULT" 'component: frontend'        "frontend component should be gone"
# The tests run against the images docker-compose.yml names, so the chart has to
# name the very same ones.
IMAGES="$(sed -n 's/^ *image: *//p' "$COMPOSE")"
[ -n "$IMAGES" ] || fail "no images found in docker-compose.yml"
for image in $IMAGES; do
  grep -qxE " *image: \"?${image//./\\.}\"?" <<<"$DEFAULT" ||
    fail "docker-compose.yml has $image, values.yaml another version"
done
# exactly one ingress path (single Service serves SPA + /api)
[ "$(grep -c 'pathType: Prefix' <<<"$DEFAULT")" = "1" ] || fail "ingress should have exactly one path"

EXTERNAL="$(helm template rel "$CHART" \
  --set secrets.secretKey=x \
  --set postgres.enabled=false \
  --set externalDatabase.url='postgresql+asyncpg://u:p@db.example.com:5432/lw' \
  --set storage.enabled=false \
  --set externalS3.endpointUrl='https://s3.example.com' \
  --set externalS3.accessKey=ak --set externalS3.secretKey=sk \
  --set redis.enabled=false \
  --set externalRedis.url='redis://redis.example.com:6379/0')"
lacks "$EXTERNAL" 'kind: StatefulSet'         "no statefulsets with external services"
has "$EXTERNAL" 'db.example.com'              "external database url wired"
has "$EXTERNAL" 'https://s3.example.com'      "external s3 endpoint wired"
has "$EXTERNAL" 'redis.example.com'           "external redis wired"

HPA="$(helm template rel "$CHART" "${SETS[@]}" --set hpa.enabled=true)"
has "$HPA" 'kind: HorizontalPodAutoscaler'    "optional HPA"

EXISTING="$(helm template rel "$CHART" --set secrets.existingSecret=mine)"
has "$EXISTING" 'name: mine'                  "existing secret wired"
lacks "$EXISTING" 'kind: Secret'              "no secret of its own next to an existing one"

KIND="$(helm template rel "$CHART" "${SETS[@]}" -f "$KIND_VALUES")"

# MinIO-era values must stop the render, not be silently ignored.
for old in minio.enabled=false secrets.minioSecretKey=x; do
  ! helm template rel "$CHART" "${SETS[@]}" --set "$old" >/dev/null 2>&1 ||
    fail "old value $old should be rejected"
done

# What the greps above can't see: misspelled or misplaced fields, wrong types,
# API versions that don't exist (yet, or any more).
if command -v kubeconform >/dev/null; then
  DIR="$(mktemp -d)"
  trap 'rm -rf "$DIR"' EXIT
  for name in DEFAULT EXTERNAL HPA EXISTING KIND; do echo "${!name}" >"$DIR/$name.yaml"; done
  for version in "${KUBERNETES_VERSIONS[@]}"; do
    kubeconform -strict -summary -kubernetes-version "$version" "$DIR" ||
      fail "not valid for Kubernetes $version"
  done
elif [ -n "${CI:-}" ]; then
  fail "kubeconform is not installed"
else
  echo "kubeconform is not installed: skipped the check against Kubernetes' schemas" >&2
fi

echo "CHART CHECKS PASSED"
