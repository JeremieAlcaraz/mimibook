#!/usr/bin/env python3
"""Smoke-test Hono static/status/rebuild parity against the Python fallback."""
from __future__ import annotations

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
from typing import Any

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
BOOK_ROOT = REPO_ROOT / "books" / "le-monde-va-vite-pas-nous"
BOOK_ID = "le-monde-va-vite-pas-nous"
RUNTIME_PUBLIC = TOOL_ROOT / "public" / BOOK_ID
PDF = RUNTIME_PUBLIC / "book.pdf"
SOURCE_MAP = RUNTIME_PUBLIC / "source-map.json"
BUILD_STATUS = RUNTIME_PUBLIC / "build-status.json"
BUILD_DIR = TOOL_ROOT / "build"


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def wait_http(url: str, timeout: float = 15.0) -> None:
    deadline = time.time() + timeout
    last_error: Exception | None = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1):  # noqa: S310 - local smoke URL
                return
        except Exception as exc:  # noqa: BLE001 - reported after timeout
            last_error = exc
            time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for {url}: {last_error}")


def request(url: str, method: str = "GET", timeout: float = 180.0) -> tuple[int, str, bytes]:
    req = urllib.request.Request(url, data=b"" if method != "GET" else None, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:  # noqa: S310 - local smoke URL
            return response.status, response.headers.get("content-type", ""), response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.headers.get("content-type", ""), exc.read()


def json_request(url: str, method: str = "GET", timeout: float = 180.0) -> tuple[int, dict[str, Any]]:
    status, _, body = request(url, method, timeout)
    return status, json.loads(body.decode("utf-8"))


def post_json(url: str, payload: dict[str, Any], timeout: float = 180.0) -> tuple[int, dict[str, Any]]:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={"content-type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:  # noqa: S310 - local smoke URL
            return response.status, json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode("utf-8"))


def read_bytes(path: Path) -> bytes | None:
    return path.read_bytes() if path.exists() else None


def restore(path: Path, content: bytes | None) -> None:
    if content is None:
        path.unlink(missing_ok=True)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)


def stop(process: subprocess.Popen[bytes]) -> None:
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)


def main() -> int:
    original = {path: read_bytes(path) for path in (PDF, SOURCE_MAP, BUILD_STATUS)}
    python_port = free_port()
    hono_port = free_port()
    log_dir = Path(tempfile.mkdtemp(prefix="pdf-review-hono-smoke-"))
    python_log = (log_dir / "python.log").open("wb")
    hono_log = (log_dir / "hono.log").open("wb")
    python_server = subprocess.Popen(
        [sys.executable, "apps/book-pdf-review/scripts/dev_server.py", "--port", str(python_port)],
        cwd=REPO_ROOT,
        env={**os.environ, "PDF_REVIEW_BOOK_ROOT": str(BOOK_ROOT), "PDF_REVIEW_BOOK_ID": BOOK_ID, "PDF_REVIEW_PUBLIC_ROOT": str(RUNTIME_PUBLIC)},
        stdout=python_log,
        stderr=subprocess.STDOUT,
    )
    env = {
        **os.environ,
        "HOST": "127.0.0.1",
        "PORT": str(hono_port),
        "PDF_REVIEW_REPO_ROOT": str(REPO_ROOT),
        "PDF_REVIEW_BOOK_ROOT": str(BOOK_ROOT),
        "PDF_REVIEW_BOOK_ID": BOOK_ID,
        "PDF_REVIEW_PUBLIC_ROOT": str(RUNTIME_PUBLIC),
        "PDF_REVIEW_DATABASE_PATH": str(log_dir / "review.sqlite"),
    }
    hono_server = subprocess.Popen(
        ["node", "apps/book-pdf-review/chat/dist/server/server.js"],
        cwd=REPO_ROOT,
        env=env,
        stdout=hono_log,
        stderr=subprocess.STDOUT,
    )

    try:
        python_base = f"http://127.0.0.1:{python_port}"
        hono_base = f"http://127.0.0.1:{hono_port}"
        wait_http(f"{python_base}/legacy/index.html")
        wait_http(f"{hono_base}/__health")

        py_static = request(f"{python_base}/legacy/index.html?pdfBust=1")
        hono_static = request(f"{hono_base}/legacy/index.html?pdfBust=1")
        if py_static[0] != 200 or hono_static[0] != 200 or py_static[2] != hono_static[2]:
            raise RuntimeError("Python and Hono did not serve identical viewer HTML")
        if not py_static[1].startswith("text/html") or not hono_static[1].startswith("text/html"):
            raise RuntimeError("Viewer HTML content type changed")
        if request(f"{hono_base}/scripts/dev_server.py")[0] != 404:
            raise RuntimeError("Hono exposed a non-public Python script")
        review_capabilities = json_request(f"{hono_base}/__review/capabilities")
        if review_capabilities[0] != 200 or review_capabilities[1].get("data", {}).get("schemaVersion") != 1:
            raise RuntimeError(f"Hono Review API is unavailable: {review_capabilities}")
        if request(f"{python_base}/__unknown", method="POST")[0] != request(
            f"{hono_base}/__unknown", method="POST"
        )[0]:
            raise RuntimeError("Unknown POST status differs between Python and Hono")

        py_status = json_request(f"{python_base}/__build-status")
        hono_status = json_request(f"{hono_base}/__build-status")
        if py_status != hono_status:
            raise RuntimeError(f"Initial build status differs: Python={py_status}, Hono={hono_status}")

        rebuild_status, rebuild = json_request(f"{hono_base}/__rebuild", method="POST")
        if rebuild_status != 200 or rebuild.get("status") != "ok":
            raise RuntimeError(f"Hono rebuild failed: HTTP {rebuild_status} {rebuild}")
        if (
            rebuild.get("pdf") != f"public/{BOOK_ID}/book.pdf"
            or rebuild.get("work_pdf") != f"public/{BOOK_ID}/work.pdf"
            or rebuild.get("source_map") != f"public/{BOOK_ID}/source-map.json"
        ):
            raise RuntimeError(f"Hono rebuild response lost dual-profile paths: {rebuild}")
        if not isinstance(rebuild.get("elapsed_ms"), int):
            raise RuntimeError("Hono rebuild response has no integer elapsed_ms")

        py_after = json_request(f"{python_base}/__build-status")
        hono_after = json_request(f"{hono_base}/__build-status")
        if py_after != hono_after or hono_after[1].get("status") != "ok":
            raise RuntimeError(f"Persisted status differs after Hono rebuild: Python={py_after}, Hono={hono_after}")

        session_status, session_payload = post_json(
            f"{hono_base}/__review/sessions",
            {"title": "Hono smoke review", "pageCount": 1},
        )
        session = session_payload.get("data", {}).get("record", {})
        if (
            session_status != 201
            or session.get("createdBy", {}).get("type") != "human"
            or len(session.get("pdf", {}).get("sha256", "")) != 64
            or len(session.get("source", {}).get("sourceMapSha256", "")) != 64
        ):
            raise RuntimeError(f"Hono Review session creation failed: HTTP {session_status} {session_payload}")
        inputs_status, inputs_payload = json_request(f"{hono_base}/__review/inputs?pageCount=1")
        if inputs_status != 200 or inputs_payload.get("data", {}).get("pdf", {}).get("sha256") != session["pdf"]["sha256"]:
            raise RuntimeError(f"Hono Review current inputs failed: HTTP {inputs_status} {inputs_payload}")
        session_id = session.get("id")
        close_status, close_payload = post_json(
            f"{hono_base}/__review/sessions/{session_id}/actions", {"action": "close"}
        )
        resume_status, resume_payload = post_json(
            f"{hono_base}/__review/sessions/{session_id}/actions", {"action": "resume"}
        )
        if (
            close_status != 200
            or close_payload.get("data", {}).get("session", {}).get("status") != "closed"
            or resume_status != 200
            or resume_payload.get("data", {}).get("session", {}).get("status") != "active"
        ):
            raise RuntimeError(f"Hono Review session controls failed: close={close_payload} resume={resume_payload}")

        print("PASS Hono gateway parity smoke")
        print("✓ Python and Hono serve identical public viewer HTML")
        print("✓ Hono refuses non-public tool files")
        print("✓ typed Review Core API reported schema v1")
        print("✓ Review Core created, closed, and resumed a server-anchored persistent session")
        print("✓ build status is shared and semantically identical")
        print(f"✓ Hono orchestrated canonical rebuild ({rebuild.get('pdf_bytes')} bytes)")
        return 0
    except Exception as exc:  # noqa: BLE001 - smoke reports complete failure context
        print(f"FAIL Hono gateway parity smoke: {exc}", file=sys.stderr)
        return 1
    finally:
        stop(hono_server)
        stop(python_server)
        python_log.close()
        hono_log.close()
        restore(PDF, original[PDF])
        restore(SOURCE_MAP, original[SOURCE_MAP])
        restore(BUILD_STATUS, original[BUILD_STATUS])
        if BUILD_DIR.exists() and not any(BUILD_DIR.iterdir()):
            BUILD_DIR.rmdir()
        for log in (log_dir / "python.log", log_dir / "hono.log"):
            log.unlink(missing_ok=True)
        for database_file in log_dir.glob("review.sqlite*"):
            database_file.unlink(missing_ok=True)
        log_dir.rmdir()


if __name__ == "__main__":
    raise SystemExit(main())
