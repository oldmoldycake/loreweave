#!/usr/bin/env bash
# v1.0 DoD: deploy the Helm chart to a throwaway kind cluster with
# ingress-nginx + cert-manager (self-signed TLS), then exercise the release
# end-to-end via deploy/scripts/dod_checks.py. No sudo anywhere; tools come
# from install-k8s-tools.sh (~/.local/bin).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PATH="$HOME/.local/bin:$PATH"
CLUSTER=loreweave-dod

bash "$ROOT/deploy/scripts/install-k8s-tools.sh"

kind get clusters 2>/dev/null | grep -qx "$CLUSTER" ||
  kind create cluster --config "$ROOT/deploy/kind/kind-config.yaml"

# `kubectl wait --for=condition=... --selector=...` errors immediately
# (rather than polling) when zero resources currently match the selector —
# it races the Deployment scheduling its first pod. Poll for existence
# before handing off to kubectl wait's own timeout.
wait_for_pod() {
  local ns=$1 selector=$2 timeout=$3
  for _ in $(seq 1 60); do
    [ -n "$(kubectl get pod -n "$ns" -l "$selector" --no-headers 2>/dev/null)" ] && break
    sleep 2
  done
  kubectl wait --namespace "$ns" --for=condition=Ready pod \
    --selector="$selector" --timeout="${timeout}s"
}

# ingress-nginx, kind flavor (hostPorts on the ingress-ready node).
kubectl apply -f https://kind.sigs.k8s.io/examples/ingress/deploy-ingress-nginx.yaml
wait_for_pod ingress-nginx app.kubernetes.io/component=controller 180

# cert-manager + the self-signed ClusterIssuer (the same manifest the chart
# README embeds). The apply retries while the webhook finishes warming up.
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/latest/download/cert-manager.yaml
wait_for_pod cert-manager app.kubernetes.io/component=webhook 180
for _ in $(seq 1 12); do
  kubectl apply -f "$ROOT/deploy/kind/selfsigned-issuer.yaml" && break
  sleep 5
done

# Build the release images and side-load them into kind (chart defaults:
# loreweave-backend:1.0.0 / loreweave-frontend:1.0.0, pullPolicy IfNotPresent).
docker build -t loreweave-backend:1.0.0 "$ROOT/backend"
docker build -t loreweave-frontend:1.0.0 "$ROOT/frontend"
kind load docker-image --name "$CLUSTER" \
  loreweave-backend:1.0.0 loreweave-frontend:1.0.0

# --wait covers Deployments/StatefulSets AND blocks on the post-install
# migrate Job hook (its OnFailure/backoffLimit absorbs postgres startup).
helm upgrade --install loreweave "$ROOT/deploy/helm/loreweave" \
  -f "$ROOT/deploy/kind/values-kind.yaml" \
  --set secrets.secretKey="$(openssl rand -hex 32)" \
  --set secrets.minioSecretKey="$(openssl rand -hex 24)" \
  --set postgres.password="$(openssl rand -hex 24)" \
  --wait --timeout 10m

for d in backend frontend worker; do
  kubectl rollout status "deploy/loreweave-$d" --timeout=300s
done
kubectl wait --for=condition=Ready certificate/loreweave-tls --timeout=180s

(cd "$ROOT/backend" && uv run python "$ROOT/deploy/scripts/dod_checks.py")
echo "DOD KIND PASSED"
