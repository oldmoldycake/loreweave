#!/usr/bin/env bash
# The design rules a linter doesn't know: fails if a banned pattern is in src/.
set -u
cd "$(dirname "$0")/.."
fail=0

check() { # check <label> <pattern> [extra grep args...]
  local label="$1" pattern="$2"; shift 2
  local hits status=0
  hits=$(grep -rnE "$@" -e "$pattern" src 2>&1) || status=$?
  [ "$status" -eq 1 ] && return 0 # nothing found; 0 is a match, 2 a broken check
  echo "GATE FAILED — $label:"
  echo "$hits"
  fail=1
}

check "window.confirm remains"        "window\.confirm"
check "native <select remains"        "<select"
check "accent-primary remains"        "accent-primary"
check "'Loading…' literal remains"    "Loading…"
check "hardcoded #6366f1 remains"     "#6366f1"
check "max-w-3xl remains"             "max-w-3xl"
check "purged white/black utility remains" "\btext-white\b|\bbg-white\b|\btext-black\b|\bbg-black\b" --include="*.tsx" --include="*.ts" --include="*.css"
check "theme glyph (◐/☀/☾) remains"   "◐|☀|☾" --include="*.tsx" --include="*.ts"
check "outline-offset-1 remains"      "outline-offset-1" --include="*.tsx" --include="*.ts" --include="*.css"
check "cytoscape reference remains"   "cytoscape"
check "getComputedStyle in src"       "getComputedStyle" --include="*.ts" --include="*.tsx"

code=(--include="*.tsx" --include="*.ts" --exclude="*.test.*")

palette="red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose"
palette+="|slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe"
check "raw palette class; use a token like text-ink or bg-surface" "-($palette)-[0-9]{2,3}\b" "${code[@]}"

# The cloth of a world is the decoration, and everything else is plain. Only what
# floats above the page, a map or the cloth casts a shadow: popups, dialogs,
# toasts, map controls, held pins, and on the writing page the panel and the cards.
floating=()
for f in Dialog Select Slider Toast Tooltip WorldTabBar IconPicker EntityMediaSection GraphPage \
  DrawHint MapCanvas MapLegend MapYearBar PinPopover mapTrail Cloth DetailsPanel LinkedCards; do
  floating+=(--exclude="$f.tsx")
done
check "shadow on something that isn't listed as floating" "(^|[\"'\` :!]|drop-|inset-|text-)shadow([-\"'\` ]|\$)" "${code[@]}" "${floating[@]}"

check "corner rounder than 'rounded'" "\brounded(-[a-z]{1,2})?-(md|[2-9]?xl|lg)\b" "${code[@]}" \
  --exclude=MapLegend.tsx --exclude=MapYearBar.tsx

[ "$fail" -eq 0 ] && echo "All UI-foundation gates pass."
exit "$fail"
