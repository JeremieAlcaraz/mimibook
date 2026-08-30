#!/usr/bin/env python3
"""Start the portable Mimibook live profile and verify its single-origin routes."""
from __future__ import annotations

import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROFILE = ROOT / "process-compose.mimibook.yaml"
CANONICAL_HOST = "host.tailnet.example"


def free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return int(listener.getsockname()[1])


def request(url: str) -> urllib.response.addinfourl:
    return urllib.request.urlopen(
        urllib.request.Request(url, headers={"Host": CANONICAL_HOST}),
        timeout=3,
    )


def wait_for(url: str, process: subprocess.Popen[str], timeout: float = 90) -> None:
    deadline = time.monotonic() + timeout
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Process Compose exited early with status {process.returncode}")
        try:
            with request(url) as response:
                if response.status == 200:
                    return
        except Exception as error:  # bounded readiness retry
            last_error = error
        time.sleep(0.5)
    raise RuntimeError(f"Timed out waiting for {url}: {last_error}")


def main() -> int:
    if shutil.which("process-compose") is None:
        raise RuntimeError("process-compose is required for the Mimibook live smoke check")
    if not any((ROOT / "build").glob("*/book.registry.json")):
        raise RuntimeError("Missing compiled book registries; run `just mimibook-live-prepare` first")

    ports = [free_port() for _ in range(4)]
    proxy_port, backend_port, review_port, cover_port = ports
    with tempfile.TemporaryDirectory(prefix="mimibook-live-smoke-") as temporary:
        log_path = Path(temporary) / "process-compose.log"
        environment = {
            **os.environ,
            "MIMIBOOK_PORT": str(proxy_port),
            "MIMIBOOK_BACKEND_PORT": str(backend_port),
            "MIMIBOOK_REVIEW_PORT": str(review_port),
            "MIMIBOOK_COVER_PORT": str(cover_port),
            "MIMIBOOK_DATA_ROOT": str(Path(temporary) / "data"),
            "MIMIBOOK_CANONICAL_HOST": CANONICAL_HOST,
            "PDF_REVIEW_CHAT_ENABLED": "false",
        }
        with log_path.open("w", encoding="utf8") as log:
            process = subprocess.Popen(
                [
                    "process-compose",
                    "--disable-dotenv",
                    "--no-server",
                    "--ordered-shutdown",
                    "-t=false",
                    "-f",
                    str(PROFILE),
                ],
                cwd=ROOT,
                env=environment,
                stdout=log,
                stderr=subprocess.STDOUT,
                text=True,
                start_new_session=True,
            )
            try:
                origin = f"http://127.0.0.1:{proxy_port}"
                wait_for(f"{origin}/__health", process)

                with request(f"{origin}/__health") as response:
                    health = json.load(response)
                assert health["status"] == "ok" and health["mode"] == "live"

                with request(f"{origin}/") as response:
                    assert "Mimibook" in response.read().decode("utf8")
                with request(f"{origin}/review/") as response:
                    review_html = response.read().decode("utf8")
                    assert "/review/@vite/client" in review_html
                with request(f"{origin}/cover/") as response:
                    cover_html = response.read().decode("utf8")
                    assert "/cover/@vite/client" in cover_html
                with request(f"{origin}/__cover-context") as response:
                    context = json.load(response)
                    assert isinstance(context, dict) and context

                print(
                    "Mimibook live smoke OK: launchpad, PDF Review, Book Cover, "
                    "canonical host allowlist and shared backend routes"
                )
                return 0
            except Exception:
                log.flush()
                print(log_path.read_text(encoding="utf8")[-12_000:], file=sys.stderr)
                raise
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGINT)
                    try:
                        process.wait(timeout=20)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                        process.wait(timeout=5)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (AssertionError, RuntimeError, urllib.error.URLError) as error:
        print(f"Mimibook live smoke failed: {error}", file=sys.stderr)
        raise SystemExit(1)
