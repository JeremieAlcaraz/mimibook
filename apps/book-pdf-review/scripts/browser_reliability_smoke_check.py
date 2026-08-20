#!/usr/bin/env python3
"""Run the authoritative browser-backed reliability smoke check.

The script starts a local static server, launches Chromium/Chrome with an
isolated temporary profile, opens the real PDF review viewer, calls
`window.pdfReviewPoc.runReliabilitySmoke()`,
`window.pdfReviewPoc.runAnnotationExportSmoke()`, and the viewer UI smokes
through the Chrome DevTools Protocol, prints fixture results, and exits non-zero on failure.

No third-party Python packages are required.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import http.server
import json
import os
import random
import shutil
import socket
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_HOST = "127.0.0.1"


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((DEFAULT_HOST, 0))
        return int(sock.getsockname()[1])


class QuietHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 - stdlib API name
        return

    def handle(self) -> None:
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
            return

    def copyfile(self, source: Any, outputfile: Any) -> None:
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            return


def start_static_server(port: int) -> socketserver.TCPServer:
    handler = lambda *args, **kwargs: QuietHTTPRequestHandler(*args, directory=str(ROOT), **kwargs)
    server = socketserver.TCPServer((DEFAULT_HOST, port), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def chrome_candidates() -> list[str]:
    env = os.environ.get("CHROME") or os.environ.get("CHROME_BIN")
    candidates = []
    if env:
        candidates.append(env)
    candidates.extend(
        [
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            shutil.which("chromium") or "",
            shutil.which("google-chrome") or "",
            shutil.which("chrome") or "",
        ]
    )
    return [candidate for candidate in candidates if candidate and Path(candidate).exists()]


def wait_json(url: str, timeout: float = 10.0) -> Any:
    deadline = time.time() + timeout
    last_error: Exception | None = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1) as response:  # noqa: S310 - local CDP URL
                return json.loads(response.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001 - report after timeout
            last_error = exc
            time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for {url}: {last_error}")


class CDPWebSocket:
    def __init__(self, ws_url: str) -> None:
        if not ws_url.startswith("ws://"):
            raise ValueError(f"Unsupported WebSocket URL: {ws_url}")
        without_scheme = ws_url[len("ws://") :]
        host_port, path = without_scheme.split("/", 1)
        host, port_str = host_port.rsplit(":", 1)
        self.host = host
        self.port = int(port_str)
        self.path = "/" + path
        self.sock = socket.create_connection((self.host, self.port), timeout=5)
        self.next_id = 0
        self._handshake()

    def _handshake(self) -> None:
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        request = (
            f"GET {self.path} HTTP/1.1\r\n"
            f"Host: {self.host}:{self.port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(request.encode("ascii"))
        response = b""
        while b"\r\n\r\n" not in response:
            response += self.sock.recv(4096)
        if b" 101 " not in response.split(b"\r\n", 1)[0]:
            raise RuntimeError(f"WebSocket handshake failed: {response[:200]!r}")
        expected_accept = base64.b64encode(
            hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")).digest()
        )
        if expected_accept not in response:
            raise RuntimeError("WebSocket handshake missing expected Sec-WebSocket-Accept")

    def _recv_exact(self, length: int) -> bytes:
        chunks = []
        remaining = length
        while remaining:
            chunk = self.sock.recv(remaining)
            if not chunk:
                raise RuntimeError("WebSocket closed unexpectedly")
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)

    def send_json(self, payload: dict[str, Any]) -> None:
        data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        header = bytearray([0x81])
        length = len(data)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        mask = os.urandom(4)
        masked = bytes(byte ^ mask[index % 4] for index, byte in enumerate(data))
        self.sock.sendall(bytes(header) + mask + masked)

    def recv_json(self) -> dict[str, Any]:
        while True:
            first, second = self._recv_exact(2)
            opcode = first & 0x0F
            masked = bool(second & 0x80)
            length = second & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]
            mask = self._recv_exact(4) if masked else b""
            data = self._recv_exact(length) if length else b""
            if masked:
                data = bytes(byte ^ mask[index % 4] for index, byte in enumerate(data))
            if opcode == 0x8:
                raise RuntimeError("WebSocket closed")
            if opcode == 0x9:  # ping; ignore for this tiny client
                continue
            if opcode != 0x1:
                continue
            return json.loads(data.decode("utf-8"))

    def call(self, method: str, params: dict[str, Any] | None = None, timeout: float = 20.0) -> dict[str, Any]:
        self.next_id += 1
        msg_id = self.next_id
        self.send_json({"id": msg_id, "method": method, "params": params or {}})
        deadline = time.time() + timeout
        previous_timeout = self.sock.gettimeout()
        try:
            while time.time() < deadline:
                self.sock.settimeout(max(0.1, deadline - time.time()))
                try:
                    message = self.recv_json()
                except TimeoutError:
                    break
                if message.get("id") == msg_id:
                    if "error" in message:
                        raise RuntimeError(f"CDP {method} error: {message['error']}")
                    return message.get("result", {})
        finally:
            self.sock.settimeout(previous_timeout)
        raise RuntimeError(f"Timed out waiting for CDP method {method} after {timeout:.1f}s")

    def close(self) -> None:
        try:
            self.sock.close()
        except Exception:
            pass


def launch_chrome(chrome_path: str, cdp_port: int, user_data_dir: Path) -> subprocess.Popen[bytes]:
    args = [
        chrome_path,
        "--headless=new",
        f"--remote-debugging-port={cdp_port}",
        f"--user-data-dir={user_data_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-extensions",
    ]
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        args.extend(["--no-sandbox", "--disable-dev-shm-usage"])
    args.append("about:blank")
    return subprocess.Popen(
        args,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def evaluate_runtime(cdp: CDPWebSocket, expression: str, timeout: float = 30.0) -> Any:
    result = cdp.call(
        "Runtime.evaluate",
        {
            "expression": expression,
            "awaitPromise": True,
            "returnByValue": True,
            "timeout": int(timeout * 1000),
        },
        timeout=timeout + 5,
    )
    if "exceptionDetails" in result:
        raise RuntimeError(f"Runtime exception: {result['exceptionDetails']}")
    remote = result.get("result", {})
    if remote.get("type") == "undefined":
        return None
    return remote.get("value")


def print_report(report: dict[str, Any]) -> None:
    print(f"{'PASS' if report.get('ok') else 'FAIL'} browser reliability smoke: {report.get('passed')}/{report.get('total')} passed")
    for result in report.get("results", []):
        match = result.get("match") or {}
        source = "no match" if not match else f"{match.get('file')}:{match.get('line_start')}-{match.get('line_end')}"
        status = (result.get("reliability") or {}).get("status", "unknown")
        suffix = "" if result.get("ok") else " — " + "; ".join(result.get("failures") or [])
        print(
            f"{'✓' if result.get('ok') else '✗'} {result.get('name')}: "
            f"{status} {match.get('match_type', 'none')} {source} "
            f"score={match.get('score', 'n/a')} {result.get('elapsed_ms')}ms{suffix}"
        )


def print_export_report(report: dict[str, Any]) -> None:
    print(f"{'PASS' if report.get('ok') else 'FAIL'} browser annotation export smoke: {report.get('passed')}/{report.get('total')} passed")
    for result in report.get("results", []):
        suffix = "" if result.get("ok") else " — " + "; ".join(result.get("failures") or [])
        print(f"{'✓' if result.get('ok') else '✗'} {result.get('name')}{suffix}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run browser-backed PDF review reliability smoke fixtures.")
    parser.add_argument("--port", type=int, default=0, help="Static server port (default: random free port).")
    parser.add_argument("--cdp-port", type=int, default=0, help="Chrome DevTools port (default: random free port).")
    parser.add_argument("--chrome", default=None, help="Path to Chromium/Chrome. Defaults to CHROME/CHROME_BIN or common macOS paths.")
    parser.add_argument("--inject-console-error", action="store_true", help="Inject a console.error in the viewer to verify the runner fails.")
    parser.add_argument("--inject-export-smoke-failure", action="store_true", help="Break a required annotation export smoke field to verify the runner fails.")
    parser.add_argument("--keep-open", action="store_true", help="Leave Chrome/server running for debugging.")
    args = parser.parse_args()

    chrome_path = args.chrome or (chrome_candidates()[0] if chrome_candidates() else None)
    if not chrome_path:
        print("Could not find Chromium/Chrome. Set CHROME=/path/to/browser.", file=sys.stderr)
        return 2

    server_port = args.port or find_free_port()
    cdp_port = args.cdp_port or find_free_port()
    server = start_static_server(server_port)
    temp_dir = Path(tempfile.mkdtemp(prefix="pdf-review-browser-smoke-"))
    chrome = launch_chrome(chrome_path, cdp_port, temp_dir)
    cdp: CDPWebSocket | None = None

    try:
        wait_json(f"http://{DEFAULT_HOST}:{cdp_port}/json/version", timeout=10)
        targets = wait_json(f"http://{DEFAULT_HOST}:{cdp_port}/json/list", timeout=10)
        page_target = next((target for target in targets if target.get("type") == "page"), None)
        if not page_target or not page_target.get("webSocketDebuggerUrl"):
            raise RuntimeError("No debuggable page target found in Chrome")
        cdp = CDPWebSocket(page_target["webSocketDebuggerUrl"])
        cdp.call("Runtime.enable")
        cdp.call("Page.enable")
        query = "reliabilitySmoke=1"
        if args.inject_console_error:
            query += "&injectConsoleError=1"
        if args.inject_export_smoke_failure:
            query += "&injectExportSmokeFailure=1"
        url = f"http://{DEFAULT_HOST}:{server_port}/_legacy/index.html?{query}"
        cdp.call("Page.navigate", {"url": url}, timeout=60)

        wait_expression = """
          new Promise((resolve, reject) => {
            const started = Date.now();
            const tick = () => {
              if (window.pdfReviewPoc && typeof window.pdfReviewPoc.runReliabilitySmoke === 'function') {
                resolve(true);
                return;
              }
              if (Date.now() - started > 15000) {
                reject(new Error('window.pdfReviewPoc.runReliabilitySmoke() did not become available'));
                return;
              }
              setTimeout(tick, 100);
            };
            tick();
          })
        """
        evaluate_runtime(cdp, wait_expression, timeout=20)
        report = evaluate_runtime(cdp, "window.pdfReviewPoc.runReliabilitySmoke()", timeout=60)
        export_report = evaluate_runtime(cdp, "window.pdfReviewPoc.runAnnotationExportSmoke()", timeout=60)
        context_report = evaluate_runtime(
            cdp,
            """
            new Promise((resolve, reject) => {
              const started = Date.now();
              const tick = () => {
                const target = document.querySelector('.page-wrap[data-page-number="3"] .textLayer span');
                if (!window.pdfReviewPoc?.getVisibleContext || !target) {
                  if (Date.now() - started > 30000) return reject(new Error('visible context prerequisites did not become ready'));
                  return setTimeout(tick, 100);
                }
                const initial = window.pdfReviewPoc.getVisibleContext();
                target.closest('.page-wrap').scrollIntoView({block: 'center'});
                const waitForPage = () => {
                  const current = window.pdfReviewPoc.getVisibleContext();
                  if (current.pageNumber === 3) return resolve({initial, current});
                  if (Date.now() - started > 30000) return reject(new Error(`visible page did not update; page=${current.pageNumber}`));
                  setTimeout(waitForPage, 100);
                };
                waitForPage();
              };
              tick();
            })
            """,
            timeout=40,
        )
        chat_report = evaluate_runtime(cdp, "window.pdfReviewPoc.runChatUiSmoke()", timeout=30)
        session_report = evaluate_runtime(cdp, "window.pdfReviewPoc.runReviewSessionUiSmoke()", timeout=30)
        console_errors = evaluate_runtime(
            cdp,
            "(window.__pdfReviewConsoleErrors || []).map(String)",
            timeout=5,
        )
        print_report(report)
        print_export_report(export_report)
        current_context = context_report.get("current", {})
        serialized_context = json.dumps(current_context, ensure_ascii=False)
        context_ok = (
            current_context.get("pageNumber") == 3
            and isinstance(current_context.get("visibleText"), str)
            and len(current_context.get("visibleText", "")) <= 6000
            and isinstance(current_context.get("sourceBlockIds"), list)
            and "book/manuscript" not in serialized_context
        )
        print(f"{'PASS' if context_ok else 'FAIL'} visible page context smoke: page={current_context.get('pageNumber')} blocks={len(current_context.get('sourceBlockIds', []))}")
        print(f"{'PASS' if chat_report.get('ok') else 'FAIL'} Annotation/Chat sidepanel smoke")
        for failure in chat_report.get("failures", []):
            print(f"✗ {failure}")
        print(f"{'PASS' if session_report.get('ok') else 'FAIL'} Review session controls smoke")
        for failure in session_report.get("failures", []):
            print(f"✗ {failure}")
        if console_errors:
            print("\nBrowser console errors:", file=sys.stderr)
            for error in console_errors:
                print(f"- {error}", file=sys.stderr)
            return 1
        return 0 if report and report.get("ok") and export_report and export_report.get("ok") and context_ok and chat_report.get("ok") and session_report.get("ok") else 1
    except (RuntimeError, urllib.error.URLError, OSError, KeyError) as exc:
        print(f"Browser-backed reliability smoke failed: {exc}", file=sys.stderr)
        return 2
    finally:
        if not args.keep_open:
            if cdp:
                cdp.close()
            chrome.terminate()
            try:
                chrome.wait(timeout=5)
            except subprocess.TimeoutExpired:
                chrome.kill()
            server.shutdown()
            server.server_close()
            shutil.rmtree(temp_dir, ignore_errors=True)
        else:
            print(f"Kept Chrome open on CDP port {cdp_port}; server on http://{DEFAULT_HOST}:{server_port}")


if __name__ == "__main__":
    raise SystemExit(main())
