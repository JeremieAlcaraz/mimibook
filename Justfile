# Book generator local commands

pdf-review:
	python3 tools/pdf-review/scripts/launch.py --build

pdf-review-build:
	python3 tools/pdf-review/scripts/rebuild_pdf.py

pdf-review-smoke:
	python3 tools/pdf-review/scripts/rebuild_loop_smoke_check.py
	python3 tools/pdf-review/scripts/browser_reliability_smoke_check.py
	python3 tools/pdf-review/scripts/reliability_smoke_check.py
