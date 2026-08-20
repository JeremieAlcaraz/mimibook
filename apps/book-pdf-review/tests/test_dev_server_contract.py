#!/usr/bin/env python3
"""Executable contract tests for the legacy PDF Review Python server.

These tests define the HTTP and worker boundary that the Hono gateway must
preserve while ``dev_server.py`` remains the fallback implementation.
"""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "dev_server.py"
SPEC = importlib.util.spec_from_file_location("pdf_review_dev_server", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"Could not load {SCRIPT}")
dev_server = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(dev_server)


class DevServerContractTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(prefix="pdf-review-server-contract-")
        self.tool_root = Path(self.temp_dir.name) / "apps" / "book-pdf-review"
        self.public = self.tool_root / "public"
        self.public.mkdir(parents=True)
        (self.tool_root / "_legacy").mkdir(parents=True)
        (self.tool_root / "_legacy" / "index.html").write_text("<!doctype html><title>PDF Review fixture</title>\n", encoding="utf-8")
        (self.public / "asset.txt").write_text("contract fixture\n", encoding="utf-8")
        self.status = self.public / "build-status.json"
        self.repo_root = Path(self.temp_dir.name)

        self.globals_patch = mock.patch.multiple(
            dev_server,
            TOOL_ROOT=self.tool_root,
            REPO_ROOT=self.repo_root,
            STATUS=self.status,
            PUBLIC_ROOT=self.public,
        )
        self.globals_patch.start()
        self.server = dev_server.http.server.ThreadingHTTPServer(("127.0.0.1", 0), dev_server.DevHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        host, port = self.server.server_address
        self.base_url = f"http://{host}:{port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        self.globals_patch.stop()
        self.temp_dir.cleanup()

    def request(self, path: str, method: str = "GET") -> tuple[int, dict[str, str], bytes]:
        data = b"" if method != "GET" else None
        request = urllib.request.Request(self.base_url + path, data=data, method=method)
        try:
            with urllib.request.urlopen(request, timeout=5) as response:  # noqa: S310 - local test server
                return response.status, dict(response.headers.items()), response.read()
        except urllib.error.HTTPError as exc:
            return exc.code, dict(exc.headers.items()), exc.read()

    def request_json(self, path: str, method: str = "GET") -> tuple[int, dict[str, str], dict[str, object]]:
        status, headers, body = self.request(path, method)
        return status, headers, json.loads(body.decode("utf-8"))

    def header(self, headers: dict[str, str], name: str) -> str:
        return next(value for key, value in headers.items() if key.lower() == name.lower())

    def test_static_public_assets_are_served_with_query_strings(self) -> None:
        status, headers, body = self.request("/legacy/index.html?pdfBust=123")
        self.assertEqual(status, 200)
        self.assertTrue(self.header(headers, "Content-Type").startswith("text/html"))
        self.assertIn(b"PDF Review fixture", body)

        status, _, body = self.request("/public/asset.txt")
        self.assertEqual(status, 200)
        self.assertEqual(body, b"contract fixture\n")

        status, headers, _ = self.request("/public/missing.txt")
        self.assertEqual(status, 404)
        self.assertTrue(self.header(headers, "Content-Type").startswith("text/html"))

    def test_build_status_is_unknown_until_a_status_file_exists(self) -> None:
        status, headers, payload = self.request_json("/__build-status?poll=1")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/json; charset=utf-8")
        self.assertEqual(payload, {"status": "unknown", "message": "No rebuild has run yet."})

    def test_build_status_returns_the_persisted_json_document(self) -> None:
        expected = {"status": "running", "updated_at": "2026-07-18T12:00:00Z", "output": "book.pdf"}
        self.status.write_text(json.dumps(expected), encoding="utf-8")
        status, _, payload = self.request_json("/__build-status")
        self.assertEqual(status, 200)
        self.assertEqual(payload, expected)

    def test_successful_rebuild_returns_worker_json_and_server_elapsed_time(self) -> None:
        worker_payload = {
            "status": "ok",
            "pdf": "public/book.pdf",
            "source_map": "public/source-map.json",
            "pdf_bytes": 123456,
            "mode": "canonical-reader-build",
        }
        completed = subprocess.CompletedProcess(
            args=[],
            returncode=0,
            stdout=json.dumps(worker_payload),
            stderr="",
        )
        with mock.patch.object(dev_server.subprocess, "run", return_value=completed) as run:
            status, headers, payload = self.request_json("/__rebuild?source=viewer", method="POST")

        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/json; charset=utf-8")
        self.assertEqual({key: payload[key] for key in worker_payload}, worker_payload)
        self.assertIsInstance(payload["elapsed_ms"], int)
        run.assert_called_once_with(
            [sys.executable, "apps/book-pdf-review/scripts/rebuild_pdf.py"],
            cwd=self.repo_root,
            text=True,
            capture_output=True,
            check=False,
        )

    def test_successful_rebuild_preserves_non_json_stdout_in_fallback_shape(self) -> None:
        completed = subprocess.CompletedProcess(args=[], returncode=0, stdout="legacy output\n", stderr="ignored")
        with mock.patch.object(dev_server.subprocess, "run", return_value=completed):
            status, _, payload = self.request_json("/__rebuild", method="POST")

        self.assertEqual(status, 200)
        self.assertEqual(payload["status"], "ok")
        self.assertEqual(payload["stdout"], "legacy output\n")
        self.assertIsInstance(payload["elapsed_ms"], int)

    def test_failed_rebuild_returns_bounded_worker_diagnostics(self) -> None:
        completed = subprocess.CompletedProcess(
            args=[],
            returncode=7,
            stdout="x" * 4500,
            stderr="y" * 4500,
        )
        with mock.patch.object(dev_server.subprocess, "run", return_value=completed):
            status, headers, payload = self.request_json("/__rebuild", method="POST")

        self.assertEqual(status, 500)
        self.assertEqual(headers["Content-Type"], "application/json; charset=utf-8")
        self.assertEqual(payload["status"], "failed")
        self.assertEqual(payload["returncode"], 7)
        self.assertEqual(payload["stdout"], "x" * 4000)
        self.assertEqual(payload["stderr"], "y" * 4000)
        self.assertIsInstance(payload["elapsed_ms"], int)

    def test_unknown_post_endpoint_uses_standard_html_404(self) -> None:
        status, headers, body = self.request("/__unknown", method="POST")
        self.assertEqual(status, 404)
        self.assertTrue(self.header(headers, "Content-Type").startswith("text/html"))
        self.assertIn(b"Unknown endpoint", body)


if __name__ == "__main__":
    unittest.main()
