#!/usr/bin/env bash
set -euo pipefail
_AGENT_REPO="${AGENT_REPO:-.}"

_IDENTITY="$(cat "$_AGENT_REPO/IDENTITY.md" 2>/dev/null || true)"
_PERSONALITY="$(cat "$_AGENT_REPO/PERSONALITY.md" 2>/dev/null || true)"
_LEARNINGS="$(cat "$_AGENT_REPO/memory/active_learnings.md" 2>/dev/null || true)"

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
      done <<< "$files"
    fi
    printf '\n'
  done <<< "$prs"

  cat <<'EOF'
Instruction: before proposing or applying mature manuscript prose edits, check this PR inventory. Do not create a new prose PR touching the same `book/chapters/**` files as an open PR unless the task explicitly says to continue, revise, or replace that PR. Prefer reviewing, extending the existing proposal, or choosing non-overlapping planning/review work.
EOF
}

_OPEN_PR_CONTEXT="$(open_pr_context)"

AGENT_CONTEXT="=== WHO YOU ARE ===

${_IDENTITY:-No identity yet.}

=== YOUR VOICE ===

${_PERSONALITY:-No personality yet.}

=== ACTIVE LEARNINGS ===

${_LEARNINGS:-No learnings yet.}

=== OPEN GITHUB PRS ===

${_OPEN_PR_CONTEXT:-No open GitHub PRs.}"
