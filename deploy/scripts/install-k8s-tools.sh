#!/usr/bin/env bash
# Installs kubectl, helm and kind as user-local static binaries (no sudo).
set -euo pipefail
BIN="$HOME/.local/bin"
mkdir -p "$BIN"

if ! command -v kubectl >/dev/null 2>&1; then
  KVER="$(curl -Ls https://dl.k8s.io/release/stable.txt)"
  curl -fLo "$BIN/kubectl" "https://dl.k8s.io/release/${KVER}/bin/linux/amd64/kubectl"
  chmod +x "$BIN/kubectl"
fi

if ! command -v helm >/dev/null 2>&1; then
  curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 \
    | HELM_INSTALL_DIR="$BIN" USE_SUDO=false bash
fi

if ! command -v kind >/dev/null 2>&1; then
  KIND_VER="$(curl -s https://api.github.com/repos/kubernetes-sigs/kind/releases/latest \
    | grep -oP '"tag_name": "\K[^"]+')"
  curl -fLo "$BIN/kind" "https://kind.sigs.k8s.io/dl/${KIND_VER}/kind-linux-amd64"
  chmod +x "$BIN/kind"
fi

kubectl version --client >/dev/null && helm version --short && kind version
echo "k8s tools ready in $BIN (ensure it is on PATH)"
