#!/usr/bin/env python3
"""Smoke-test the supported Hono launcher, rebuild route, and process cleanup."""
from __future__ import annotations

import argparse
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
PDF = TOOL_ROOT / "public" / "book.pdf"
SOURCE_MAP = TOOL_ROOT / "public" / "source-map.json"
BUILD_STATUS = TOOL_ROOT / "public" / "build-status.json"


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def request(url: str, method: str = "GET", timeout: float = 180.0) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=b"" if method != "GET" else None, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:  # noqa: S310 - local smoke URL
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def wait_ready(url: str, process: subprocess.Popen[bytes], timeout: float = 120.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"launcher exited before readiness with code {process.returncode}")
        try:
            if request(url, timeout=1)[0] == 200:
                return
        except (urllib.error.URLError, TimeoutError, OSError):
            pass
        time.sleep(0.1)
    raise RuntimeError(f"timed out waiting for {url}")


def read_bytes(path: Path) -> bytes | None:
    return path.read_bytes() if path.exists() else None


def restore(path: Path, content: bytes | None) -> None:
    if content is None:
        path.unlink(missing_ok=True)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)


def main() -> int:
    parser = argparse.ArgumentParser(description="Smoke-test a supported PDF Review launcher path.")
    parser.add_argument("--server", choices=("hono", "python"), default="hono")
    parser.add_argument("--ui", choices=("webapp", "legacy"), default="legacy", help="T15: also exercise the webapp front (requires --server hono).")
    args = parser.parse_args()
    if args.ui == "webapp" and args.server != "hono":
        parser.error("--ui webapp requires --server hono")
    original = {path: read_bytes(path) for path in (PDF, SOURCE_MAP, BUILD_STATUS)}
    port = free_port()
    log_fd, log_name = tempfile.mkstemp(prefix="pdf-review-launcher-", suffix=".log")
    os.close(log_fd)
    log_path = Path(log_name)
    database_path = log_path.with_suffix(".sqlite")
    log = log_path.open("wb")
    env = {
        **os.environ,
        "PYTHONUNBUFFERED": "1",
        # T15: OPENAI_API_KEY/OPENAI_MODEL used to gate chat before epic #107 (Pi
        # replaced that with PDF_REVIEW_CHAT_ENABLED, always-on by default) - the
        # "--ui legacy" branch below now disables chat explicitly instead, so it
        # keeps testing a real "chat unavailable" response rather than a dead one.
        "PDF_REVIEW_DATABASE_PATH": str(database_path),
    }
    launch_command = [
        sys.executable,
        "apps/book-pdf-review/scripts/launch.py",
        "--build",
        "--no-open",
        "--port",
        str(port),
    ]
    if args.server == "hono":
        launch_command.extend(["--ui", args.ui])
        if args.ui == "legacy":
            # This branch of the check exercises the legacy content-shape contract
            # (/legacy/index.html, chat_unavailable, Review Core API) and doesn't
            # need a fresh chat/webapp build every run.
            launch_command.append("--skip-chat-build")
            env["PDF_REVIEW_CHAT_ENABLED"] = "0"
    else:
        launch_command.extend(["--server", "python"])
    process = subprocess.Popen(
        launch_command,
        cwd=REPO_ROOT,
        env=env,
        stdout=log,
        stderr=subprocess.STDOUT,
    )
    base = f"http://127.0.0.1:{port}"
    try:
        readiness_url = f"{base}/__health" if args.server == "hono" else f"{base}/legacy/index.html"
        wait_ready(readiness_url, process)
        viewer_path = "/" if args.ui == "webapp" else "/legacy/index.html"
        status, html = request(f"{base}{viewer_path}")
        if args.ui == "webapp":
            if status != 200 or b'<div id="root"></div>' not in html or b"/assets/" not in html:
                raise RuntimeError("launcher did not serve the built webapp index")
            asset_path = next(
                (line.split('src="', 1)[1].split('"', 1)[0] for line in html.decode("utf-8").splitlines() if 'src="/assets/' in line),
                None,
            )
            if asset_path is None or request(f"{base}{asset_path}")[0] != 200:
                raise RuntimeError("launcher did not serve the webapp JavaScript bundle")
        elif status != 200 or b"Annotation" not in html or b"chatPanel" not in html:
            raise RuntimeError("launcher did not serve the integrated Annotation/Chat viewer")
        if args.server == "hono":
            capabilities_status, capabilities_body = request(f"{base}/__chat-capabilities")
            capabilities = json.loads(capabilities_body)
            expected_chat = args.ui == "webapp"
            if capabilities_status != 200 or capabilities.get("chat") is not expected_chat:
                raise RuntimeError(f"unexpected Chat capability boundary: HTTP {capabilities_status} {capabilities}")
            if not expected_chat:
                chat_status, chat_body = request(f"{base}/__chat", method="POST")
                chat_payload = json.loads(chat_body)
                if chat_status != 503 or chat_payload.get("error", {}).get("code") != "chat_unavailable":
                    raise RuntimeError(f"disabled launcher chat boundary is unsafe: HTTP {chat_status} {chat_payload}")
            review_status, review_body = request(f"{base}/__review/capabilities")
            review_payload = json.loads(review_body)
            if review_status != 200 or review_payload.get("data", {}).get("schemaVersion") != 1:
                raise RuntimeError(f"Review Core API is unavailable: HTTP {review_status} {review_payload}")
        rebuild_status, rebuild_body = request(f"{base}/__rebuild", method="POST")
        rebuild = json.loads(rebuild_body)
        if rebuild_status != 200 or rebuild.get("status") != "ok":
            raise RuntimeError(f"launcher rebuild failed: HTTP {rebuild_status} {rebuild}")

        process.terminate()
        process.wait(timeout=15)
        if process.returncode != 0:
            raise RuntimeError(f"launcher shutdown returned {process.returncode}")
        try:
            request(readiness_url, timeout=1)
            raise RuntimeError(f"{args.server} child still answered after launcher shutdown")
        except (urllib.error.URLError, TimeoutError, OSError):
            pass

        print(f"PASS PDF Review {args.server}/{args.ui} launcher smoke")
        print(f"✓ one launcher process prepared assets and served the {args.ui} viewer")
        if args.server == "hono":
            print(f"✓ Chat capability boundary reported chat={args.ui == 'webapp'}")
            if args.ui == "legacy":
                print("✓ disabled Chat returned a safe 503")
            print("✓ typed Review Core API reported schema v1")
        print(f"✓ viewer rebuild succeeded through {args.server}")
        print(f"✓ SIGTERM stopped the launcher and {args.server} child without an orphan")
        return 0
    except Exception as exc:  # noqa: BLE001 - smoke reports complete context
        print(f"FAIL PDF Review {args.server} launcher smoke: {exc}", file=sys.stderr)
        return 1
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
        log.close()
        if process.returncode not in (0, None):
            print(log_path.read_text(encoding="utf-8", errors="replace"), file=sys.stderr)
        log_path.unlink(missing_ok=True)
        for suffix in ("", "-wal", "-shm"):
            Path(f"{database_path}{suffix}").unlink(missing_ok=True)
        for path, content in original.items():
            restore(path, content)


if __name__ == "__main__":
    raise SystemExit(main())
