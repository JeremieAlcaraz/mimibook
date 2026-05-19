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

before_diff="$(git status --porcelain)"
cargo run -- skill-evolve

after_diff="$(git status --porcelain)"
if [ "$before_diff" = "$after_diff" ]; then
  echo "skill-evolve: no repository changes produced; skipping"
  exit 0
fi

# Intentionally do not commit or reset .skill_evolve_counter yet. Issue #10 will
# add commit gating and counter reset after validated real mutations.
echo "skill-evolve: mutation written to working tree for later validation/commit gating"
