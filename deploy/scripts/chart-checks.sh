#!/usr/bin/env bash
# Chart contract checks: helm lint + rendered-manifest assertions.
set -euo pipefail
CHART="$(cd "$(dirname "$0")/../helm/loreweave" && pwd)"
fail() { echo "FAIL: $1" >&2; exit 1; }

SETS=(--set secrets.secretKey=x --set secrets.storageSecretKey=x --set postgres.password=x)
helm lint "$CHART" "${SETS[@]}" >/dev/null || fail "helm lint"

DEFAULT="$(helm template rel "$CHART" "${SETS[@]}")"
echo "$DEFAULT" | grep -q 'path: /api/readyz'            || fail "backend readiness probe"
echo "$DEFAULT" | grep -q 'path: /api/healthz'           || fail "backend liveness probe"
echo "$DEFAULT" | grep -q 'RUN_MIGRATIONS: "0"'          || fail "migrations disabled on backend (Job owns them)"
echo "$DEFAULT" | grep -q 'kind: StatefulSet'            || fail "in-cluster postgres statefulset"
echo "$DEFAULT" | grep -q 'helm.sh/hook: post-install,pre-upgrade' || fail "migration job hook"
echo "$DEFAULT" | grep -q 'alembic'                      || fail "migration job runs alembic"
echo "$DEFAULT" | grep -q 'kind: Ingress'                || fail "ingress rendered by default"
echo "$DEFAULT" | grep -q 'secretName: loreweave-tls'    || fail "ingress TLS secret"
echo "$DEFAULT" | grep -q 'name: rel-loreweave-web'      || fail "web service/deployment named -web"
echo "$DEFAULT" | grep -q 'TRUSTED_PROXY_COUNT: "1"'     || fail "login limit must not trust forged addresses"
echo "$DEFAULT" | grep -q 'proxy-body-size'              || fail "ingress body-size for map uploads"
echo "$DEFAULT" | grep -q 'component: frontend'          && fail "frontend component should be gone"
# exactly one ingress path (single Service serves SPA + /api)
[ "$(echo "$DEFAULT" | grep -c 'pathType: Prefix')" = "1" ] || fail "ingress should have exactly one path"

EXTERNAL="$(helm template rel "$CHART" \
  --set secrets.secretKey=x \
  --set postgres.enabled=false \
  --set externalDatabase.url='postgresql+asyncpg://u:p@db.example.com:5432/lw' \
  --set storage.enabled=false \
  --set externalS3.endpointUrl='https://s3.example.com' \
  --set externalS3.accessKey=ak --set externalS3.secretKey=sk \
  --set redis.enabled=false \
  --set externalRedis.url='redis://redis.example.com:6379/0')"
echo "$EXTERNAL" | grep -q 'kind: StatefulSet' && fail "no statefulsets with external services"
echo "$EXTERNAL" | grep -q 'db.example.com'              || fail "external database url wired"
echo "$EXTERNAL" | grep -q 'https://s3.example.com'      || fail "external s3 endpoint wired"
echo "$EXTERNAL" | grep -q 'redis.example.com'           || fail "external redis wired"

HPA="$(helm template rel "$CHART" "${SETS[@]}" --set hpa.enabled=true)"
echo "$HPA" | grep -q 'kind: HorizontalPodAutoscaler'    || fail "optional HPA"

# MinIO-era values must stop the render, not be silently ignored.
for old in minio.enabled=false secrets.minioSecretKey=x; do
  helm template rel "$CHART" "${SETS[@]}" --set "$old" >/dev/null 2>&1 &&
    fail "old value $old should be rejected"
done

echo "CHART CHECKS PASSED"
