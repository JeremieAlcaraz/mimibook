#!/usr/bin/env bash
set -euo pipefail

_COMMON_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_REPO_ROOT="$(cd "$_COMMON_DIR/.." && pwd)"

if [ -z "${REPO:-}" ]; then
  REPO=$(git remote get-url origin 2>/dev/null | sed -E 's|.*github\.com[:/]||; s|\.git$||' || true)
fi

BOT_SLUG="${BOT_SLUG:-template-agent}"
BOT_LOGIN="${BOT_LOGIN:-${BOT_SLUG}[bot]}"
BIRTH_DATE="${BIRTH_DATE:-$(date +%Y-%m-%d)}"
