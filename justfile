# Local commands for the book, its publication pipeline, and the PDF review tool.

pdf book_root="books/le-monde-va-vite-pas-nous" profile="reader-pocket":
	just book-project-compile "{{book_root}}" build
	python3 scripts/build_reader_pdf.py --book-root "{{book_root}}" --profile "{{profile}}"

pdf-a4 book_root="books/le-monde-va-vite-pas-nous":
	just book-project-compile "{{book_root}}" build
	python3 scripts/build_reader_pdf.py --book-root "{{book_root}}" --profile review-a4

check: book-project-check pdf-review-contracts pi-resources-check

pi-resources-check:
	node --test .pi/tests/*.test.mjs

multi-book-check:
	python3 scripts/test_multi_book_isolation.py

# Build every declarative book and both web tools for the unified Mimibook entry point.
mimibook-build:
	python3 scripts/prepare_mimibook_runtime.py

# Production-style local server; run `just mimibook-build` first.
mimibook-serve host="127.0.0.1" port="8765":
	MIMIBOOK_LAUNCHPAD=true PDF_REVIEW_UI=webapp PDF_REVIEW_REPO_ROOT="$(pwd)" HOST="{{host}}" PORT="{{port}}" node apps/book-pdf-review/chat/dist/server/server.js

# Prepare only declarative book artifacts; Vite and tsx serve source directly.
mimibook-live-prepare:
	python3 scripts/prepare_mimibook_runtime.py --live

# Validate the portable profile without starting any process.
mimibook-live-check:
	process-compose --disable-dotenv --no-server --dry-run -f process-compose.mimibook.yaml
	pnpm --dir apps/book-pdf-review/chat typecheck
	pnpm --dir apps/book-pdf-review/webapp typecheck
	pnpm --dir apps/book-cover typecheck

# Run the canonical local live workspace on http://127.0.0.1:8765.
mimibook-live: mimibook-live-prepare
	process-compose --disable-dotenv --no-server --ordered-shutdown -f process-compose.mimibook.yaml

mimibook-live-smoke:
	python3 scripts/mimibook_live_smoke_check.py

book-cover-context book_root pdf:
	python3 scripts/prepare_book_cover_context.py --book-root "{{book_root}}" --pdf "{{pdf}}"

book-cover-dev book_root:
	just book-project-compile "{{book_root}}" build
	pnpm --dir apps/book-cover run render-back -- --book-root "{{book_root}}"
	python3 scripts/build_reader_pdf.py --book-root "{{book_root}}" --output "/tmp/book-cover-$(basename "{{book_root}}").pdf"
	just book-cover-context "{{book_root}}" "/tmp/book-cover-$(basename "{{book_root}}").pdf"
	VITE_BOOK_COVER_CONTEXT_URL=/book-context.json pnpm --dir apps/book-cover dev --host 127.0.0.1

# Render the selected book's declarative back cover as one derived PNG.
book-cover-render-back book_root="books/le-monde-va-vite-pas-nous":
	just book-project-compile "{{book_root}}" build
	pnpm --dir apps/book-cover run render-back -- --book-root "{{book_root}}"

# Build and validate one explicitly selected cover project, then atomically package it.
book-cover-release book_root project version="v1":
	just book-project-compile "{{book_root}}" build
	python3 scripts/build_reader_pdf.py --book-root "{{book_root}}" --profile reader-pocket --output "/tmp/book-cover-release-$(basename "{{book_root}}").pdf"
	pnpm --dir apps/book-cover run release -- --book-root "{{book_root}}" --project "{{project}}" --interior "/tmp/book-cover-release-$(basename "{{book_root}}").pdf" --version "{{version}}"

book-project-check:
	just --justfile packages/book-project/justfile check

book-project-validate book_root:
	pnpm --dir packages/book-project run build
	node packages/book-project/dist/src/cli.js validate --book-root "{{book_root}}"

book-project-compile book_root output_root="build":
	pnpm --dir packages/book-project run build
	node packages/book-project/dist/src/cli.js compile --book-root "{{book_root}}" --output-root "{{output_root}}"

review: pdf-review

review-check: check pdf-review-smoke

# Hono is the validated default; Python remains the explicit rollback path.
# The Plannotator-style webapp (T14) is the default UI; pdf-review-legacy is
# the explicit, tested rollback to the vanilla viewer.
# Convenience entrypoint for the canonical book. For another book, always use
# `pdf-review-book <book-root>` so the selected context is visible in the command.
pdf-review:
	just pdf-review-book books/le-monde-va-vite-pas-nous

pdf-review-book book_root:
	python3 apps/book-pdf-review/scripts/launch.py --build --server hono --ui webapp --book-root "{{book_root}}"

pdf-review-clean-runtime book_root:
	python3 apps/book-pdf-review/scripts/clean_runtime.py --book-root "{{book_root}}"

pdf-review-dev:
	python3 apps/book-pdf-review/scripts/launch.py --server hono --ui webapp --dev

pdf-review-legacy:
	python3 apps/book-pdf-review/scripts/launch.py --build --server hono --ui legacy

pdf-review-python:
	python3 apps/book-pdf-review/scripts/launch.py --build --server python

pdf-review-hono:
	just pdf-review

pdf-review-build:
	python3 apps/book-pdf-review/scripts/rebuild_pdf.py

pdf-review-chat-install:
	pnpm --dir apps/book-pdf-review/chat install --frozen-lockfile

pdf-review-chat-build:
	pnpm --dir apps/book-pdf-review/chat build

pdf-review-chat-check:
	pnpm --dir apps/book-pdf-review/chat check

pdf-review-chat-smoke:
	pnpm --dir apps/book-pdf-review/chat smoke

pdf-review-hono-smoke:
	pnpm --dir apps/book-pdf-review/chat build
	python3 apps/book-pdf-review/scripts/hono_gateway_smoke_check.py
	python3 apps/book-pdf-review/scripts/launcher_smoke_check.py --server hono --ui legacy
	python3 apps/book-pdf-review/scripts/launcher_smoke_check.py --server hono --ui webapp
	python3 apps/book-pdf-review/scripts/launcher_smoke_check.py --server python --ui legacy
	node apps/book-pdf-review/chat/scripts/cutover-smoke.mjs

pdf-review-chat-dev:
	pnpm --dir apps/book-pdf-review/chat dev

# Isolated Plannotator-style webapp workspace (epic #87), built by the
# launcher when the webapp UI is selected.
pdf-review-webapp-install:
	pnpm --dir apps/book-pdf-review/webapp install --frozen-lockfile

pdf-review-webapp-build:
	pnpm --dir apps/book-pdf-review/webapp build

pdf-review-webapp-check:
	pnpm --dir apps/book-pdf-review/webapp check

pdf-review-webapp-dev:
	pnpm --dir apps/book-pdf-review/webapp dev

pdf-review-handoff batch book_root:
	python3 apps/book-pdf-review/scripts/prepare_ai_handoff.py {{batch}} --book-root "{{book_root}}"

pdf-review-export-session-handoff session output book_root:
	pnpm --dir apps/book-pdf-review/chat build:server
	PDF_REVIEW_BOOK_ROOT="{{book_root}}" node apps/book-pdf-review/chat/scripts/export-review-handoff.mjs {{session}} {{output}}

pdf-review-archive-session session slug book_root:
	pnpm --dir apps/book-pdf-review/chat build:server
	PDF_REVIEW_BOOK_ROOT="{{book_root}}" node apps/book-pdf-review/chat/scripts/archive-review-session.mjs {{session}} --slug {{slug}}

pdf-review-handoff-smoke:
	python3 apps/book-pdf-review/scripts/ai_handoff_smoke_check.py

pdf-review-contracts:
	python3 -m unittest discover -s apps/book-pdf-review/tests -p 'test_*.py'

pdf-review-smoke: pdf-review-contracts pdf-review-hono-smoke
	python3 apps/book-pdf-review/scripts/rebuild_loop_smoke_check.py --keep-artifacts
	python3 apps/book-pdf-review/scripts/browser_reliability_smoke_check.py
	python3 apps/book-pdf-review/scripts/reliability_smoke_check.py
	python3 apps/book-pdf-review/scripts/ai_handoff_smoke_check.py

# Génère les fichiers de secrets depuis 1Password (jamais versionnés)
env:
    #!/usr/bin/env bash
    set -euo pipefail
    # Service account 1Password "agents" (Trousseau) : sans app ni Touch ID ; sinon repli sur l'app
    if t="$(/usr/bin/security find-generic-password -s op-service-account -a agents -w 2>/dev/null)"; then export OP_SERVICE_ACCOUNT_TOKEN="$t"; fi
    gen() { op inject --account my.1password.eu --force -i "$1" -o "$2" >/dev/null && chmod 600 "$2" && echo "✅ $2"; }
    gen .env.tpl .env
