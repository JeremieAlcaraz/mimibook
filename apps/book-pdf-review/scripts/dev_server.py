#!/usr/bin/env python3
"""Static dev server with a local rebuild endpoint for the integrated PDF review tool."""
from __future__ import annotations

import argparse
import http.server
import os
import json
import subprocess
import sys
import time
from urllib.parse import unquote, urlsplit, urlunsplit
from pathlib import Path
from typing import Any

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
PUBLIC_ROOT = Path(os.environ.get("PDF_REVIEW_PUBLIC_ROOT", str(TOOL_ROOT / "public"))).expanduser().resolve()
STATUS = PUBLIC_ROOT / "build-status.json"


class DevHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(TOOL_ROOT), **kwargs)

    def translate_path(self, path: str) -> str:
        parsed = urlsplit(path)
        if parsed.path.startswith("/public/"):
            return str(PUBLIC_ROOT / unquote(parsed.path[len("/public/"):]))
        return super().translate_path(path)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 - stdlib API name
        print(f"[{time.strftime('%H:%M:%S')}] {self.address_string()} {format % args}")

    def send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = (json.dumps(payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 - stdlib API name
        if self.path.split("?", 1)[0] == "/__build-status":
            if STATUS.exists():
                self.send_json(200, json.loads(STATUS.read_text(encoding="utf-8")))
            else:
                self.send_json(200, {"status": "unknown", "message": "No rebuild has run yet."})
            return
        parsed = urlsplit(self.path)
        if parsed.path == "/legacy" or parsed.path.startswith("/legacy/"):
            self.path = urlunsplit(("", "", "/_legacy" + parsed.path[len("/legacy"):], parsed.query, ""))
        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802 - stdlib API name
        if self.path.split("?", 1)[0] != "/__rebuild":
            self.send_error(404, "Unknown endpoint")
            return
        started = time.time()
        proc = subprocess.run(
            [sys.executable, "apps/book-pdf-review/scripts/rebuild_pdf.py"],
            cwd=REPO_ROOT,
            text=True,
            capture_output=True,
            check=False,
        )
        elapsed_ms = round((time.time() - started) * 1000)
        if proc.returncode == 0:
            try:
                payload = json.loads(proc.stdout)
            except json.JSONDecodeError:
                payload = {"status": "ok", "stdout": proc.stdout}
            payload["elapsed_ms"] = elapsed_ms
            self.send_json(200, payload)
            return
        self.send_json(
            500,
            {
                "status": "failed",
                "elapsed_ms": elapsed_ms,
                "returncode": proc.returncode,
                "stdout": proc.stdout[-4000:],
                "stderr": proc.stderr[-4000:],
            },
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the PDF review dev server with rebuild endpoint.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    server = http.server.ThreadingHTTPServer((args.host, args.port), DevHandler)
    print(f"Serving {TOOL_ROOT} at http://{args.host}:{args.port}/legacy/index.html")
    print("Rebuild endpoint: POST /__rebuild")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping dev server")
        return 0
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
