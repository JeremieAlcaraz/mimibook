#!/usr/bin/env python3
"""Prepare and launch PDF Review through Hono or the explicit Python fallback."""
from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from typing import Sequence

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
CHAT_ROOT = TOOL_ROOT / "chat"
CHAT_NODE_MODULES = CHAT_ROOT / "node_modules"
CHAT_SERVER = CHAT_ROOT / "dist" / "server" / "server.js"
CHAT_BUNDLE = TOOL_ROOT / "public" / "chat-client.js"


class LaunchError(RuntimeError):
    """Expected launcher failure with an actionable user-facing message."""


def run_checked(command: Sequence[str], label: str, env: dict[str, str] | None = None) -> None:
    result = subprocess.run(
        list(command),
        cwd=REPO_ROOT,
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        diagnostic = (result.stderr or result.stdout).strip()
        raise LaunchError(f"{label} failed with code {result.returncode}{f': {diagnostic}' if diagnostic else '.'}")


MINIMUM_NODE_VERSION = (22, 14, 0)


def node_version() -> tuple[int, int, int]:
    result = subprocess.run(["node", "--version"], text=True, capture_output=True, check=False)
    try:
        parts = result.stdout.strip().lstrip("v").split(".")
        return int(parts[0]), int(parts[1]), int(parts[2].split("-", 1)[0])
    except (ValueError, IndexError) as exc:
        raise LaunchError("Could not determine the installed Node.js version.") from exc


def ensure_hono_workspace() -> None:
    if shutil.which("node") is None:
        raise LaunchError("Node.js 22.14.0 or newer is required for the Hono launcher. Use --server python for the fallback.")
    if node_version() < MINIMUM_NODE_VERSION:
        raise LaunchError("Node.js 22.14.0 or newer is required by the Chat and Review Core runtime. Use --server python for the fallback.")
    if shutil.which("pnpm") is None:
        raise LaunchError("pnpm is required for the Hono launcher. Use --server python for the fallback.")
    isolated_env = {**os.environ, "NPM_CONFIG_USERCONFIG": "/dev/null"}
    if not CHAT_NODE_MODULES.exists():
        print("Installing the isolated PDF Review chat workspace…")
        run_checked(
            ["pnpm", "--dir", "tools/pdf-review/chat", "install", "--frozen-lockfile"],
            "Chat workspace installation",
            isolated_env,
        )
    print("Building the PDF Review Chat client and Hono gateway…")
    run_checked(["pnpm", "--dir", "tools/pdf-review/chat", "build"], "Chat workspace build", isolated_env)
    missing = [path for path in (CHAT_BUNDLE, CHAT_SERVER) if not path.is_file()]
    if missing:
        names = ", ".join(str(path.relative_to(REPO_ROOT)) for path in missing)
        raise LaunchError(f"Chat workspace build did not produce: {names}")


def ensure_port_available(host: str, port: int) -> None:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            probe.bind((host, port))
    except OSError as exc:
        raise LaunchError(f"Cannot start PDF Review on {host}:{port}: the address is unavailable ({exc}).") from exc


def wait_for_http(process: subprocess.Popen[bytes], url: str, timeout: float = 15.0) -> None:
    deadline = time.monotonic() + timeout
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise LaunchError(f"PDF Review server exited before becoming ready (code {process.returncode}).")
        try:
            with urllib.request.urlopen(url, timeout=1) as response:  # noqa: S310 - local launcher URL
                if response.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_error = exc
        time.sleep(0.1)
    raise LaunchError(f"Timed out waiting for PDF Review at {url}: {last_error}")


def stop_process_tree(process: subprocess.Popen[bytes], timeout: float = 8.0) -> None:
    if process.poll() is not None:
        return
    try:
        if os.name == "posix":
            os.killpg(process.pid, signal.SIGTERM)
        else:
            process.terminate()
    except ProcessLookupError:
        return
    try:
        process.wait(timeout=timeout)
        return
    except subprocess.TimeoutExpired:
        pass
    try:
        if os.name == "posix":
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
    except ProcessLookupError:
        return
    process.wait(timeout=5)


def prepare_assets(pdf: Path | None, build: bool) -> dict[str, object]:
    command = [sys.executable, "tools/pdf-review/scripts/prepare_review.py"]
    if pdf:
        command.extend(["--pdf", str(pdf)])
    if build:
        command.append("--build")
    result = subprocess.run(command, cwd=REPO_ROOT, text=True, capture_output=True, check=False)
    if result.returncode != 0:
        raise LaunchError((result.stderr or result.stdout).strip() or "PDF Review asset preparation failed.")
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise LaunchError("PDF Review asset preparation returned invalid JSON.") from exc


def env_file_declares(name: str) -> bool:
    env_file = REPO_ROOT / ".env"
    if not env_file.is_file():
        return False
    for raw_line in env_file.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if line.startswith("export "):
            line = line[len("export ") :].lstrip()
        if line and not line.startswith("#") and line.partition("=")[0].strip() == name:
            return True
    return False


def server_command(server: str, host: str, port: int) -> tuple[list[str], dict[str, str]]:
    env = dict(os.environ)
    if server == "hono":
        env.update({"HOST": host, "PORT": str(port), "PDF_REVIEW_REPO_ROOT": str(REPO_ROOT)})
        env_file_args = ["--env-file=.env"] if (REPO_ROOT / ".env").is_file() else []
        return ["node", *env_file_args, str(CHAT_SERVER.relative_to(REPO_ROOT))], env
    return [sys.executable, "tools/pdf-review/scripts/dev_server.py", "--host", host, "--port", str(port)], env


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Launch PDF Review against the latest produced reader PDF.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--server", choices=("python", "hono"), default="hono", help="Server boundary. Hono is the validated default; Python remains the explicit rollback.")
    parser.add_argument("--pdf", type=Path, default=None, help="Explicit PDF to review. Defaults to newest releases/*.pdf unless --build is used.")
    parser.add_argument("--build", action="store_true", help="Build the canonical reader PDF into the review tool before launching.")
    parser.add_argument("--no-open", action="store_true", help="Do not open the viewer URL in the default browser.")
    parser.add_argument("--skip-chat-build", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if args.port < 1 or args.port > 65_535:
        parser.error("--port must be between 1 and 65535")
    if args.skip_chat_build and args.server != "hono":
        parser.error("--skip-chat-build only applies to --server hono")
    return args


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    process: subprocess.Popen[bytes] | None = None
    previous_sigterm = signal.getsignal(signal.SIGTERM)

    def interrupt_on_sigterm(_signum: int, _frame: object) -> None:
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt_on_sigterm)
    try:
        ensure_port_available(args.host, args.port)
        payload = prepare_assets(args.pdf, args.build)
        if args.server == "hono" and not args.skip_chat_build:
            ensure_hono_workspace()
        if args.server == "hono":
            missing = [path for path in (CHAT_BUNDLE, CHAT_SERVER) if not path.is_file()]
            if missing:
                raise LaunchError("Hono assets are missing. Run without --skip-chat-build or use --server python.")

        url = f"http://{args.host}:{args.port}/public/index.html"
        health_url = f"http://{args.host}:{args.port}/__health" if args.server == "hono" else url
        command, env = server_command(args.server, args.host, args.port)
        print(f"Prepared PDF review assets from {payload.get('source_pdf', payload.get('mode'))}")
        print(f"Starting {args.server.capitalize()} PDF Review at {url}")
        if args.server == "hono":
            model = os.environ.get("OPENAI_MODEL", "").strip()
            has_openai_key = bool(os.environ.get("OPENAI_API_KEY", "").strip()) or env_file_declares("OPENAI_API_KEY")
            if has_openai_key:
                model_label = model or ("OPENAI_MODEL from .env" if env_file_declares("OPENAI_MODEL") else "gpt-4.1-mini")
                print(f"Chat: direct OpenAI enabled with {model_label}")
            else:
                print("Chat: UI available; OPENAI_API_KEY is not configured")
        process = subprocess.Popen(
            command,
            cwd=REPO_ROOT,
            env=env,
            start_new_session=(os.name == "posix"),
        )
        wait_for_http(process, health_url)
        print(f"PDF Review is ready: {url}")
        if not args.no_open:
            webbrowser.open(url)
        print("Press Ctrl-C to stop the server.")
        return process.wait()
    except KeyboardInterrupt:
        print("\nStopping PDF Review…")
        return 0
    except LaunchError as exc:
        print(f"PDF Review launch failed: {exc}", file=sys.stderr)
        return 1
    finally:
        if process is not None:
            stop_process_tree(process)
        signal.signal(signal.SIGTERM, previous_sigterm)


if __name__ == "__main__":
    raise SystemExit(main())
