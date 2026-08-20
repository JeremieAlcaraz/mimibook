#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
source "$(dirname "$0")/agent_context.sh"

changed_paths() {
  {
    git diff --name-only
    git ls-files --others --exclude-standard
  } | sed '/^$/d' | sort -u
}

has_chapter_changes() {
  changed_paths | grep -q '^book/manuscript/chapters/'
}

editorial_pr_changed_paths() {
  changed_paths | grep -Ev '^(agent/state/day-count|agent/state/skill-evolve-counter|agent/journals/JOURNAL\.md)$' || true
}

editorial_pr_chapter_paths() {
  editorial_pr_changed_paths | grep '^book/manuscript/chapters/' || true
}

has_conflicting_open_chapter_pr() {
  local current_chapter_files="$1"
  local conflict_found=1

  if [[ -z "${current_chapter_files// }" ]]; then
    return 1
  fi

  while IFS= read -r number; do
    [ -z "$number" ] && continue
    local files
    files="$(gh api "repos/${GITHUB_REPOSITORY}/pulls/${number}/files" --jq '.[].filename')"

    while IFS= read -r chapter_file; do
      [ -z "$chapter_file" ] && continue
      if grep -Fxq "$chapter_file" <<< "$files"; then
        echo "Conflict: open PR #$number already touches $chapter_file"
        conflict_found=0
      fi
    done <<< "$current_chapter_files"
  done < <(gh pr list --state open --json number --jq '.[].number')

  return "$conflict_found"
}

restore_editorial_runtime_files() {
  git restore --staged agent/state/day-count agent/state/skill-evolve-counter agent/journals/JOURNAL.md 2>/dev/null || true
  git restore agent/state/day-count agent/state/skill-evolve-counter agent/journals/JOURNAL.md 2>/dev/null || true
}

slugify_branch_part() {
  tr '[:upper:]' '[:lower:]' \
    | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//' \
    | cut -c1-60
}

create_editorial_pr() {
  local day="$1"
  local commit_title="$2"
  local changed_file_list="$3"
  local slug
  slug="$(printf '%s' "$commit_title" | slugify_branch_part)"
  if [[ -z "$slug" ]]; then
    slug="mature-manuscript-edit"
  fi

  local run_suffix="${GITHUB_RUN_ID:-local}"
  local branch="editorial/day-${day}-${run_suffix}-${slug}"

  git checkout -b "$branch"
  git add -A
  restore_editorial_runtime_files
  git commit -m "$commit_title"
  git push -u origin "$branch"

  local body_file
  body_file="$(mktemp)"
  cat > "$body_file" <<EOF
## Ce que cette PR change

Cette PR propose une modification de prose sur un manuscrit presque terminé. Elle touche les fichiers suivants :

$(printf '%s\n' "$changed_file_list" | sed 's/^/- `/' | sed 's/$/`/')

## Pourquoi

Le but est d'améliorer la lecture sans ajouter de matière inutile : rythme, clarté, respiration, chaleur, transitions ou petites corrections de sens.

## À vérifier

- Est-ce que la voix reste douce, lucide et humaine ?
- Est-ce que le passage devient plus lisible sans devenir plus explicatif ?
- Est-ce que les coupes, fusions ou reformulations respectent le parcours du lecteur ?
- Est-ce qu'aucune affirmation nouvelle non sourcée n'a été ajoutée ?

## Validation

Le workflow a lancé :

- \`cargo fmt\`
- \`cargo build\`
- \`cargo test\`
EOF

  gh pr create \
    --base main \
    --head "$branch" \
    --title "$commit_title" \
    --body-file "$body_file"
}

# DAY_COUNT is a run counter, not a calendar day: each scheduled evolution
# session should experience itself as Day X, then persist X+1 for the next run.
DAY="$(cat agent/state/day-count 2>/dev/null || echo 0)"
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
echo "$next" > agent/state/day-count

# Count this project-evolution session toward the separate skill-evolution gate.
skill_counter="$(cat agent/state/skill-evolve-counter 2>/dev/null || echo 0)"
if [[ "$skill_counter" =~ ^[0-9]+$ ]]; then
  echo $((skill_counter + 1)) > agent/state/skill-evolve-counter
fi

if git diff --quiet && [[ -z "$(git ls-files --others --exclude-standard)" ]]; then
  echo "No changes to commit."
else
  commit_title="$(cat target/evolve_commit_title 2>/dev/null || true)"
  if [[ -z "${commit_title// }" ]]; then
    commit_title="Day $DAY : Small Durable Book Improvement"
  fi

  changed_file_list="$(changed_paths)"
  if has_chapter_changes; then
    chapter_file_list="$(editorial_pr_chapter_paths)"
    if has_conflicting_open_chapter_pr "$chapter_file_list"; then
      echo "Skipping editorial PR creation: an open PR already owns at least one changed chapter file."
      echo "Choose a non-overlapping chapter, review the existing PR, or explicitly continue that PR instead."
      exit 0
    fi

    echo "Chapter prose changed in mature manuscript mode; opening a PR instead of committing to main."
    create_editorial_pr "$DAY" "$commit_title" "$(editorial_pr_changed_paths)"
  else
    git add -A
    git commit -m "$commit_title"
  fi
fi
