#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
source "$(dirname "$0")/agent_context.sh"

THRESHOLD="${SKILL_EVOLVE_THRESHOLD:-5}"
COUNTER_FILE="agent/state/skill-evolve-counter"
CONTRACT_FILE="agent/skills/skill-evolve/CONTRACT.md"
TITLE_FILE="target/skill_evolve_commit_title"
PHASE_FILE="book/project/workflows.md"
COUNT="$(cat "$COUNTER_FILE" 2>/dev/null || echo 0)"

phase="$(awk -F: '/^current_phase:/ {gsub(/[[:space:]]/, "", $2); print $2; exit}' "$PHASE_FILE" 2>/dev/null || true)"
if [ "$phase" != "writing" ]; then
  echo "skill-evolve: disabled while current_phase is '${phase:-missing}'; review workflow requires an explicit human request"
  exit 0
fi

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

rm -f "$TITLE_FILE"
cargo run -- skill-evolve

changed_files="$(git diff --name-only)"
if [ -z "$changed_files" ]; then
  echo "skill-evolve: no repository changes produced; skipping"
  exit 0
fi

if git diff -- agent/skills/_journal.md | grep -q "Cycle placeholder"; then
  echo "skill-evolve: refusing to commit placeholder journal text"
  git checkout -- .
  exit 1
fi

skill_changes="$(printf '%s\n' "$changed_files" | grep -E '^agent/skills/[^/]+/SKILL\.md$' | grep -v '^agent/skills/skill-evolve/SKILL\.md$' || true)"
journal_changed="$(printf '%s\n' "$changed_files" | grep -E '^agent/skills/_journal\.md$' || true)"
only_counter="$(printf '%s\n' "$changed_files" | grep -v '^agent/state/skill-evolve-counter$' || true)"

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

if [ ! -s "$TITLE_FILE" ]; then
  echo "skill-evolve: missing validated idea title; refusing to commit"
  git checkout -- .
  exit 1
fi

title="$(head -n 1 "$TITLE_FILE" | tr -d '`' | cut -c 1-80)"
if [ -z "${title// }" ]; then
  echo "skill-evolve: empty validated idea title; refusing to commit"
  git checkout -- .
  exit 1
fi

if printf '%s' "$title" | grep -Eiq '\b(placeholder|cycle|run|runs|update|updates|updated|updating|provider|model|tool|tools|infrastructure|commit|script|workflow|process|implementation|automation|openai|chatgpt|gpt|claude|anthropic)\b'; then
  echo "skill-evolve: validated idea title contains forbidden wording: $title"
  git checkout -- .
  exit 1
fi

cargo fmt
cargo build
cargo test

printf '0\n' > "$COUNTER_FILE"

git add -A
git commit -m "skill-evolve: $title"
