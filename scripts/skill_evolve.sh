#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
source "$(dirname "$0")/agent_context.sh"

THRESHOLD="${SKILL_EVOLVE_THRESHOLD:-5}"
COUNTER_FILE=".skill_evolve_counter"
COUNT="$(cat "$COUNTER_FILE" 2>/dev/null || echo 0)"

if [ "$COUNT" -lt "$THRESHOLD" ] && [ "${FORCE_RUN:-}" != "true" ]; then
  echo "skill-evolve: counter $COUNT < threshold $THRESHOLD; skipping"
  exit 0
fi

cargo build
cargo test
mkdir -p skills
printf '\n## Cycle placeholder\n\nNo skill mutation yet. Replace scripts/skill_evolve.sh with your real meta-evolution loop.\n' >> skills/_journal.md
printf '0\n' > "$COUNTER_FILE"

git add -A
git commit -m "skill-evolve: placeholder cycle" || true
