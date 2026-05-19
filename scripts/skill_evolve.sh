#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
source "$(dirname "$0")/agent_context.sh"

THRESHOLD="${SKILL_EVOLVE_THRESHOLD:-5}"
COUNTER_FILE=".skill_evolve_counter"
CONTRACT_FILE="skills/skill-evolve/CONTRACT.md"
COUNT="$(cat "$COUNTER_FILE" 2>/dev/null || echo 0)"

if [ "$COUNT" -lt "$THRESHOLD" ] && [ "${FORCE_RUN:-}" != "true" ]; then
  echo "skill-evolve: counter $COUNT < threshold $THRESHOLD; skipping"
  exit 0
fi

cargo build
cargo test

if [ ! -f "$CONTRACT_FILE" ]; then
  echo "skill-evolve: missing contract at $CONTRACT_FILE; skipping without changes"
  exit 0
fi

cat <<EOF
skill-evolve: real mutation loop is not implemented yet.
skill-evolve: contract loaded from $CONTRACT_FILE.
skill-evolve: skipping without repository changes instead of creating a placeholder commit.
EOF

# Intentionally do not reset .skill_evolve_counter here. The counter should only
# reset after a future implementation applies and validates a real skill mutation.
exit 0
