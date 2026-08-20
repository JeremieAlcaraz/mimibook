#!/usr/bin/env python3
"""Smoke-test the rebuild/viewer loop through Hono or the Python rollback.

This check starts the selected server on a free port, triggers POST /__rebuild,
checks the build status/artifacts, then opens the cache-busted viewer in headless
Chrome and verifies the rebuilt PDF reaches selectable-page readiness.

It restores tracked generated artifacts before exiting so the smoke check does
not leave the git worktree dirty.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from browser_reliability_smoke_check import (  # type: ignore
    CDPWebSocket,
    DEFAULT_HOST,
    chrome_candidates,
    evaluate_runtime,
    find_free_port,
    launch_chrome,
    wait_json,
)

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
BOOK_ROOT = REPO_ROOT / "books" / "le-monde-va-vite-pas-nous"
BOOK_ID = "le-monde-va-vite-pas-nous"
RUNTIME_PUBLIC = TOOL_ROOT / "public" / BOOK_ID
PDF = RUNTIME_PUBLIC / "book.pdf"
WORK_PDF = RUNTIME_PUBLIC / "work.pdf"
SOURCE_MAP = RUNTIME_PUBLIC / "source-map.json"
BUILD_STATUS = RUNTIME_PUBLIC / "build-status.json"
BUILD_DIR = TOOL_ROOT / "build"


def read_bytes_if_exists(path: Path) -> bytes | None:
    return path.read_bytes() if path.exists() else None


def restore_file(path: Path, data: bytes | None) -> None:
    if data is None:
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def request_json(url: str, method: str = "GET", timeout: float = 60.0) -> dict[str, Any]:
    data = b"" if method != "GET" else None
    request = urllib.request.Request(url, data=data, method=method)
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - local smoke URL
        return json.loads(response.read().decode("utf-8"))


def wait_http(url: str, timeout: float = 10.0) -> None:
    deadline = time.time() + timeout
    last_error: Exception | None = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1):  # noqa: S310 - local smoke URL
                return
        except Exception as exc:  # noqa: BLE001 - report after timeout
            last_error = exc
            time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for {url}: {last_error}")


def assert_condition(failures: list[str], condition: bool, message: str) -> None:
    if not condition:
        failures.append(message)


def main() -> int:
    parser = argparse.ArgumentParser(description="Smoke-test the PDF Review rebuild/viewer loop.")
    parser.add_argument("--server", choices=("hono", "python"), default="hono", help="Server boundary to exercise (default: Hono).")
    parser.add_argument("--port", type=int, default=0, help="Server port (default: random free port).")
    parser.add_argument("--cdp-port", type=int, default=0, help="Chrome DevTools port (default: random free port).")
    parser.add_argument("--chrome", default=None, help="Path to Chromium/Chrome. Defaults to CHROME/CHROME_BIN or common paths.")
    parser.add_argument("--viewer-timeout", type=float, default=180.0, help="Seconds to wait for all selectable PDF pages (default: 180).")
    parser.add_argument("--inject-smoke-failure", action="store_true", help="Drop a required response field to verify the smoke fails.")
    parser.add_argument("--keep-artifacts", action="store_true", help="Keep rebuilt per-book PDFs, source-map, and build status instead of restoring originals.")
    parser.add_argument("--keep-open", action="store_true", help="Leave Chrome/dev server running for debugging.")
    args = parser.parse_args()

    chrome_path = args.chrome or (chrome_candidates()[0] if chrome_candidates() else None)
    if not chrome_path:
        print("Could not find Chromium/Chrome. Set CHROME=/path/to/browser.", file=sys.stderr)
        return 2

    original_pdf = read_bytes_if_exists(PDF)
    original_work_pdf = read_bytes_if_exists(WORK_PDF)
    original_map = read_bytes_if_exists(SOURCE_MAP)
    original_status = read_bytes_if_exists(BUILD_STATUS)
    server_port = args.port or find_free_port()
    cdp_port = args.cdp_port or find_free_port()
    temp_dir = Path(tempfile.mkdtemp(prefix="pdf-review-rebuild-smoke-"))
    if args.server == "hono":
        server_command = ["node", "apps/book-pdf-review/chat/dist/server/server.js"]
        server_env = {
            **os.environ,
            "HOST": DEFAULT_HOST,
            "PORT": str(server_port),
            "PDF_REVIEW_REPO_ROOT": str(REPO_ROOT),
            "PDF_REVIEW_BOOK_ROOT": str(BOOK_ROOT),
            "PDF_REVIEW_BOOK_ID": BOOK_ID,
            "PDF_REVIEW_PUBLIC_ROOT": str(RUNTIME_PUBLIC),
            "PDF_REVIEW_DATABASE_PATH": str(temp_dir / "review.sqlite"),
            "OPENAI_API_KEY": "",
            "OPENAI_MODEL": "",
        }
    else:
        server_command = [sys.executable, "apps/book-pdf-review/scripts/dev_server.py", "--host", DEFAULT_HOST, "--port", str(server_port)]
        server_env = {
            **os.environ,
            "PDF_REVIEW_BOOK_ROOT": str(BOOK_ROOT),
            "PDF_REVIEW_BOOK_ID": BOOK_ID,
            "PDF_REVIEW_PUBLIC_ROOT": str(RUNTIME_PUBLIC),
        }
    server = subprocess.Popen(
        server_command,
        cwd=REPO_ROOT,
        env=server_env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    chrome = launch_chrome(chrome_path, cdp_port, temp_dir)
    cdp: CDPWebSocket | None = None
    failures: list[str] = []

    try:
        readiness_url = f"http://{DEFAULT_HOST}:{server_port}/__health" if args.server == "hono" else f"http://{DEFAULT_HOST}:{server_port}/legacy/index.html"
        wait_http(readiness_url, timeout=15)
        rebuild = request_json(f"http://{DEFAULT_HOST}:{server_port}/__rebuild", method="POST", timeout=120)
        if args.inject_smoke_failure:
            rebuild.pop("pdf", None)
        status = request_json(f"http://{DEFAULT_HOST}:{server_port}/__build-status", timeout=10)

        assert_condition(failures, rebuild.get("status") == "ok", "POST /__rebuild did not return status=ok")
        assert_condition(failures, rebuild.get("pdf") == f"public/{BOOK_ID}/book.pdf", "POST /__rebuild missing isolated pdf path")
        assert_condition(failures, rebuild.get("work_pdf") == f"public/{BOOK_ID}/work.pdf", "POST /__rebuild missing isolated work_pdf path")
        assert_condition(failures, rebuild.get("source_map") == f"public/{BOOK_ID}/source-map.json", "POST /__rebuild missing isolated source_map path")
        assert_condition(failures, isinstance(rebuild.get("pdf_bytes"), int) and rebuild["pdf_bytes"] > 100_000, "POST /__rebuild pdf_bytes is invalid")
        assert_condition(failures, isinstance(rebuild.get("work_pdf_bytes"), int) and rebuild["work_pdf_bytes"] > 100_000, "POST /__rebuild work_pdf_bytes is invalid")
        assert_condition(failures, PDF.exists() and PDF.stat().st_size > 100_000, "public/book.pdf was not generated")
        assert_condition(failures, WORK_PDF.exists() and WORK_PDF.stat().st_size > 100_000, "public/work.pdf was not generated")
        assert_condition(failures, SOURCE_MAP.exists() and SOURCE_MAP.stat().st_size > 100_000, "public/source-map.json was not generated")
        assert_condition(failures, status.get("status") == "ok", "GET /__build-status did not return status=ok")
        assert_condition(failures, status.get("pdf") == f"public/{BOOK_ID}/book.pdf", "GET /__build-status missing isolated pdf path")
        assert_condition(failures, status.get("work_pdf") == f"public/{BOOK_ID}/work.pdf", "GET /__build-status missing isolated work_pdf path")
        if failures:
            print(f"FAIL rebuild loop smoke: {len(failures)} failure(s)")
            for failure in failures:
                print(f"✗ {failure}")
            return 1

        wait_json(f"http://{DEFAULT_HOST}:{cdp_port}/json/version", timeout=10)
        targets = wait_json(f"http://{DEFAULT_HOST}:{cdp_port}/json/list", timeout=10)
        page_target = next((target for target in targets if target.get("type") == "page"), None)
        if not page_target or not page_target.get("webSocketDebuggerUrl"):
            raise RuntimeError("No debuggable page target found in Chrome")
        cdp = CDPWebSocket(page_target["webSocketDebuggerUrl"])
        cdp.call("Runtime.enable")
        cdp.call("Page.enable")
        url = f"http://{DEFAULT_HOST}:{server_port}/legacy/index.html?pdfBust={int(time.time() * 1000)}"
        cdp.call("Page.navigate", {"url": url}, timeout=60)
        readiness_script = """
            new Promise((resolve, reject) => {
              const started = Date.now();
              const tick = () => {
                const status = document.getElementById('status')?.textContent || '';
                const selectableTextItems = document.querySelectorAll('.textLayer span').length;
                if (window.pdfReviewPoc && selectableTextItems > 0) {
                  resolve({status, href: location.href, blocks: window.pdfReviewPoc.sourceMap.blocks.length, selectableTextItems});
                  return;
                }
                if (Date.now() - started > __VIEWER_TIMEOUT_MS__) {
                  reject(new Error(`viewer did not become ready; status=${status}`));
                  return;
                }
                setTimeout(tick, 200);
              };
              tick();
            })
            """.replace("__VIEWER_TIMEOUT_MS__", str(round(args.viewer_timeout * 1000)))
        viewer = evaluate_runtime(cdp, readiness_script, timeout=args.viewer_timeout + 10)
        assert_condition(failures, "pdfBust=" in viewer.get("href", ""), "viewer URL did not include pdfBust")
        assert_condition(failures, viewer.get("blocks", 0) > 1000, "viewer did not load expected source map block count")
        assert_condition(failures, viewer.get("selectableTextItems", 0) > 0, "viewer did not render selectable PDF text")

        if failures:
            print(f"FAIL rebuild loop smoke: {len(failures)} failure(s)")
            for failure in failures:
                print(f"✗ {failure}")
            return 1
        print(f"PASS rebuild loop smoke ({args.server})")
        print(f"✓ POST /__rebuild rebuilt {rebuild.get('pdf')} ({rebuild.get('pdf_bytes')} bytes)")
        print("✓ GET /__build-status returned ok")
        print(f"✓ viewer loaded cache-busted PDF with selectable text: {viewer.get('status')}")
        return 0
    except (RuntimeError, urllib.error.URLError, OSError, KeyError, json.JSONDecodeError) as exc:
        print(f"FAIL rebuild loop smoke: {exc}", file=sys.stderr)
        return 2
    finally:
        if not args.keep_open:
            if cdp:
                cdp.close()
            chrome.terminate()
            server.terminate()
            try:
                chrome.wait(timeout=5)
            except subprocess.TimeoutExpired:
                chrome.kill()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()
        else:
            print(f"Kept {args.server} server open at http://{DEFAULT_HOST}:{server_port}; Chrome CDP port {cdp_port}")
        if not args.keep_artifacts:
            restore_file(PDF, original_pdf)
            restore_file(WORK_PDF, original_work_pdf)
            restore_file(SOURCE_MAP, original_map)
            restore_file(BUILD_STATUS, original_status)
            if BUILD_DIR.exists() and not any(BUILD_DIR.iterdir()):
                BUILD_DIR.rmdir()


if __name__ == "__main__":
    raise SystemExit(main())
