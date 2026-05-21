#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
source "$(dirname "$0")/agent_context.sh"

# DAY_COUNT is a run counter, not a calendar day: each scheduled evolution
# session should experience itself as Day X, then persist X+1 for the next run.
DAY="$(cat DAY_COUNT 2>/dev/null || echo 0)"
echo "=== Book Sprout evolution session: day $DAY ==="
echo "$AGENT_CONTEXT" | head -80

# Verify the repository is healthy before asking the model to change files.
cargo fmt
cargo build
cargo test

# Run one constrained provider-powered book turn. The Rust CLI asks the
# configured model for structured JSON, writes only approved book/memory paths,
# and adds a journal entry.
cargo run -- evolve

# Verify again after model-written changes.
cargo fmt
cargo build
cargo test

next=$((DAY + 1))
echo "$next" > DAY_COUNT

# Count this project-evolution session toward the separate skill-evolution gate.
skill_counter="$(cat .skill_evolve_counter 2>/dev/null || echo 0)"
if [[ "$skill_counter" =~ ^[0-9]+$ ]]; then
  echo $((skill_counter + 1)) > .skill_evolve_counter
fi

if git diff --quiet; then
  echo "No changes to commit."
else
  git add -A
  commit_title="$(cat target/evolve_commit_title 2>/dev/null || true)"
  if [[ -z "${commit_title// }" ]]; then
    commit_title="Day $DAY : Small Durable Book Improvement"
  fi
  git commit -m "$commit_title"
fi
