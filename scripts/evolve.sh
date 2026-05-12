#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
source "$(dirname "$0")/agent_context.sh"

DAY="$(cat DAY_COUNT 2>/dev/null || echo 0)"
echo "=== Evolution session: day $DAY ==="
echo "$AGENT_CONTEXT" | head -80

cargo fmt
cargo build
cargo test

mkdir -p journals memory
if ! grep -q "## Day $DAY" journals/JOURNAL.md 2>/dev/null; then
  tmp="$(mktemp)"
  {
    echo "# Journal"
    echo
    echo "## Day $DAY — Template session"
    echo
    echo "Verified the template pipeline. Replace scripts/evolve.sh with your real agent loop."
    echo
    tail -n +2 journals/JOURNAL.md 2>/dev/null || true
  } > "$tmp"
  mv "$tmp" journals/JOURNAL.md
fi

next=$((DAY + 1))
echo "$next" > DAY_COUNT

if git diff --quiet; then
  echo "No changes to commit."
else
  git add -A
  git commit -m "Day $DAY: template evolution checkpoint" || true
fi
