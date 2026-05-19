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

if [ -n "$(git status --porcelain)" ]; then
  echo "skill-evolve: working tree is not clean; refusing to mix generated mutations with existing changes"
  git status --short
  exit 1
fi

cargo fmt
cargo build
cargo test

if [ ! -f "$CONTRACT_FILE" ]; then
  echo "skill-evolve: missing contract at $CONTRACT_FILE; skipping without changes"
  exit 0
fi

cargo run -- skill-evolve

changed_files="$(git diff --name-only)"
if [ -z "$changed_files" ]; then
  echo "skill-evolve: no repository changes produced; skipping"
  exit 0
fi

if git diff -- skills/_journal.md | grep -q "Cycle placeholder"; then
  echo "skill-evolve: refusing to commit placeholder journal text"
  git checkout -- .
  exit 1
fi

skill_changes="$(printf '%s\n' "$changed_files" | grep -E '^skills/[^/]+/SKILL\.md$' | grep -v '^skills/skill-evolve/SKILL\.md$' || true)"
journal_changed="$(printf '%s\n' "$changed_files" | grep -E '^skills/_journal\.md$' || true)"
only_counter="$(printf '%s\n' "$changed_files" | grep -v '^\.skill_evolve_counter$' || true)"

if [ -z "$only_counter" ]; then
  echo "skill-evolve: only $COUNTER_FILE changed; skipping without commit"
  git checkout -- "$COUNTER_FILE"
  exit 0
fi

if [ -z "$skill_changes" ] || [ -z "$journal_changed" ]; then
  echo "skill-evolve: refusing to commit without both a skill mutation and a skill journal entry"
  echo "Changed files:"
  printf '%s\n' "$changed_files"
  git checkout -- .
  exit 1
fi

cargo fmt
cargo build
cargo test

printf '0\n' > "$COUNTER_FILE"

title="$(grep -m 1 '^## ' skills/_journal.md | sed 's/^## //' | tr -d '`' | cut -c 1-80)"
if [ -z "${title// }" ]; then
  title="Improve Skill Behavior"
fi

git add -A
git commit -m "skill-evolve: $title"
