#!/usr/bin/env bash
# v1.6 UI-foundations gates: fails if any banned pattern survives the sweep.
set -u
cd "$(dirname "$0")/.."
fail=0

check() { # check <label> <pattern> [extra grep args...]
  local label="$1" pattern="$2"; shift 2
  local hits
  hits=$(grep -rn "$pattern" src "$@" 2>/dev/null)
  if [ -n "$hits" ]; then
    echo "GATE FAILED — $label:"
    echo "$hits"
    fail=1
  fi
}

check "window.confirm remains"        "window\.confirm"
check "native <select remains"        "<select"
check "accent-primary remains"        "accent-primary"
check "'Loading…' literal remains"    "Loading…"
check "hardcoded #6366f1 remains"     "#6366f1"
check "max-w-3xl remains"             "max-w-3xl"
check "raw palette class remains"     "text-stone-\|bg-stone-\|text-indigo-\|bg-indigo-" --include="*.tsx"
check "purged white/black utility remains" "\btext-white\b\|\bbg-white\b\|\btext-black\b\|\bbg-black\b" --include="*.tsx" --include="*.ts" --include="*.css"
check "theme glyph (◐/☀/☾) remains"   "◐\|☀\|☾" --include="*.tsx" --include="*.ts"
check "outline-offset-1 remains"      "outline-offset-1" --include="*.tsx" --include="*.ts" --include="*.css"
check "cytoscape reference remains"   "cytoscape"
check "getComputedStyle in src"       "getComputedStyle" --include="*.ts" --include="*.tsx"

[ "$fail" -eq 0 ] && echo "All UI-foundation gates pass."
exit "$fail"
