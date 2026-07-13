#!/usr/bin/env bash
set -euo pipefail
_AGENT_REPO="${AGENT_REPO:-.}"

_IDENTITY="$(cat "$_AGENT_REPO/agent/IDENTITY.md" 2>/dev/null || true)"
_PERSONALITY="$(cat "$_AGENT_REPO/agent/PERSONALITY.md" 2>/dev/null || true)"
_LEARNINGS="$(cat "$_AGENT_REPO/agent/memory/active_learnings.md" 2>/dev/null || true)"

github_pr_cli_available() {
  command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1
}

blocked_chapter_files_from_open_prs() {
  if ! github_pr_cli_available; then
    return 0
  fi

  local prs
  prs="$(gh pr list --state open --limit 10 --json number --jq '.[].number' 2>/dev/null || true)"
  if [[ -z "$prs" ]]; then
    return 0
  fi

  while IFS= read -r number; do
    [[ -z "${number:-}" ]] && continue
    gh pr view "$number" --json files --jq '.files[].path' 2>/dev/null \
      | grep '^book/manuscript/chapters/' || true
  done <<< "$prs" | sort -u
}

open_pr_context() {
  if ! command -v gh >/dev/null 2>&1; then
    printf 'GitHub PR context unavailable: gh CLI is not installed.\n'
    return 0
  fi

  if ! gh auth status >/dev/null 2>&1; then
    printf 'GitHub PR context unavailable: gh CLI is not authenticated.\n'
    return 0
  fi

  local prs
  prs="$(gh pr list --state open --limit 10 --json number,title,headRefName,isDraft,updatedAt,url --jq '.[] | [.number, .title, .headRefName, .isDraft, .updatedAt, .url] | @tsv' 2>/dev/null || true)"
  if [[ -z "$prs" ]]; then
    printf 'No open GitHub PRs.\n'
    return 0
  fi

  printf 'Open GitHub PRs that may affect this evolution run:\n\n'
  local blocked_chapter_files=""
  while IFS=$'\t' read -r number title head_ref is_draft updated_at url; do
    [[ -z "${number:-}" ]] && continue
    local status="open"
    if [[ "$is_draft" == "true" ]]; then
      status="draft"
    fi
    printf -- '- #%s %s\n' "$number" "$title"
    printf '  - status: %s\n' "$status"
    printf '  - branch: `%s`\n' "$head_ref"
    printf '  - updated_at: %s\n' "$updated_at"
    printf '  - url: %s\n' "$url"
    printf '  - files:\n'
    local files
    files="$(gh pr view "$number" --json files --jq '.files[].path' 2>/dev/null || true)"
    if [[ -z "$files" ]]; then
      printf '    - unknown\n'
    else
      while IFS= read -r file; do
        [[ -z "$file" ]] && continue
        printf '    - `%s`\n' "$file"
        if [[ "$file" == book/manuscript/chapters/* ]]; then
          blocked_chapter_files+="- \`$file\` — already owned by PR #$number ($url)"$'\n'
        fi
      done <<< "$files"
    fi
    printf '\n'
  done <<< "$prs"

  if [[ -n "$blocked_chapter_files" ]]; then
    printf 'Blocked chapter files for new editorial PRs:\n\n'
    printf '%s\n' "$blocked_chapter_files"
  fi

  cat <<'EOF'
Instruction: treat the blocked chapter files above as unavailable for new prose PRs. Do not edit those `book/manuscript/chapters/**` files unless the task explicitly says to continue, revise, or replace the existing PR. Choose a different chapter, a global review, publication prep, process work, or another non-overlapping durable improvement instead.
EOF
}

export BLOCKED_CHAPTER_FILES="$(blocked_chapter_files_from_open_prs)"
_OPEN_PR_CONTEXT="$(open_pr_context)"

AGENT_CONTEXT="=== WHO YOU ARE ===

${_IDENTITY:-No identity yet.}

=== YOUR VOICE ===

${_PERSONALITY:-No personality yet.}

=== ACTIVE LEARNINGS ===

${_LEARNINGS:-No learnings yet.}

=== OPEN GITHUB PRS ===

${_OPEN_PR_CONTEXT:-No open GitHub PRs.}"
