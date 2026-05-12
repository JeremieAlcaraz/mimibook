#!/usr/bin/env bash
set -euo pipefail
_AGENT_REPO="${AGENT_REPO:-.}"

_IDENTITY="$(cat "$_AGENT_REPO/IDENTITY.md" 2>/dev/null || true)"
_PERSONALITY="$(cat "$_AGENT_REPO/PERSONALITY.md" 2>/dev/null || true)"
_LEARNINGS="$(cat "$_AGENT_REPO/memory/active_learnings.md" 2>/dev/null || true)"

AGENT_CONTEXT="=== WHO YOU ARE ===

${_IDENTITY:-No identity yet.}

=== YOUR VOICE ===

${_PERSONALITY:-No personality yet.}

=== ACTIVE LEARNINGS ===

${_LEARNINGS:-No learnings yet.}"
