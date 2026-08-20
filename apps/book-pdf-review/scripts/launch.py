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
DEFAULT_BOOK_ROOT = REPO_ROOT / "books" / "le-monde-va-vite-pas-nous"
CHAT_ROOT = TOOL_ROOT / "chat"
CHAT_NODE_MODULES = CHAT_ROOT / "node_modules"
CHAT_SERVER = CHAT_ROOT / "dist" / "server" / "server.js"
CHAT_BUNDLE = TOOL_ROOT / "_legacy" / "chat-client.js"
WEBAPP_ROOT = TOOL_ROOT / "webapp"
WEBAPP_NODE_MODULES = WEBAPP_ROOT / "node_modules"
WEBAPP_DIST = TOOL_ROOT / "public-webapp"
WEBAPP_INDEX = WEBAPP_DIST / "index.html"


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
            ["pnpm", "--dir", "apps/book-pdf-review/chat", "install", "--frozen-lockfile"],
            "Chat workspace installation",
            isolated_env,
        )
    print("Building the PDF Review Chat client and Hono gateway…")
    run_checked(["pnpm", "--dir", "apps/book-pdf-review/chat", "build"], "Chat workspace build", isolated_env)
    missing = [path for path in (CHAT_BUNDLE, CHAT_SERVER) if not path.is_file()]
    if missing:
        names = ", ".join(str(path.relative_to(REPO_ROOT)) for path in missing)
        raise LaunchError(f"Chat workspace build did not produce: {names}")


def ensure_webapp_workspace() -> None:
    """Build the Plannotator-style webapp (T14's `--ui webapp`). Mirrors
    `ensure_hono_workspace()`'s install-then-build shape; Node/pnpm are
    already required by that function and run first."""
    isolated_env = {**os.environ, "NPM_CONFIG_USERCONFIG": "/dev/null"}
    if not WEBAPP_NODE_MODULES.exists():
        print("Installing the isolated PDF Review webapp workspace…")
        run_checked(
            ["pnpm", "--dir", "apps/book-pdf-review/webapp", "install", "--frozen-lockfile"],
            "Webapp workspace installation",
            isolated_env,
        )
    print("Building the PDF Review webapp…")
    run_checked(["pnpm", "--dir", "apps/book-pdf-review/webapp", "build"], "Webapp workspace build", isolated_env)
    if not WEBAPP_INDEX.is_file():
        raise LaunchError(f"Webapp build did not produce: {WEBAPP_INDEX}")


def cleanup_stale_dev_processes(host: str, ports: Sequence[int]) -> None:
    """Stop only known PDF Review dev processes occupying the requested ports.

    A previous Ctrl-C can leave Hono/Vite children behind. Never kill an
    unrelated listener: inspect its command line and fail normally if it is
    not one of our own processes.
    """
    if os.name != "posix" or shutil.which("lsof") is None:
        return
    known_markers = (
        "apps/book-pdf-review/chat/dist/server/server.js",
        "apps/book-pdf-review/webapp/node_modules/.bin/../vite/bin/vite.js",
        "apps/book-pdf-review/webapp/node_modules/.bin/vite",
        "pnpm --dir apps/book-pdf-review/webapp dev",
    )
    for port in ports:
        result = subprocess.run(
            ["lsof", "-nP", "-t", f"-iTCP:{port}", "-sTCP:LISTEN"],
            text=True,
            capture_output=True,
            check=False,
        )
        for raw_pid in result.stdout.splitlines():
            try:
                pid = int(raw_pid.strip())
            except ValueError:
                continue
            if pid == os.getpid():
                continue
            command_result = subprocess.run(["ps", "-p", str(pid), "-o", "command="], text=True, capture_output=True, check=False)
            command = command_result.stdout.strip()
            if not any(marker in command for marker in known_markers):
                raise LaunchError(f"Port {port} is used by an unrelated process: {command or pid}")
            try:
                os.killpg(os.getpgid(pid), signal.SIGTERM)
            except (ProcessLookupError, PermissionError):
                try:
                    os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
    time.sleep(0.25)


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


def prepare_assets(pdf: Path | None, build: bool, book_root: Path) -> dict[str, object]:
    command = [sys.executable, "apps/book-pdf-review/scripts/prepare_review.py", "--book-root", str(book_root)]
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


def dev_webapp_command(host: str, port: int, api_port: int) -> tuple[list[str], dict[str, str]]:
    env = dict(os.environ)
    env.update({"PDF_REVIEW_VITE_PORT": str(port), "PDF_REVIEW_API_TARGET": f"http://{host}:{api_port}"})
    return ["pnpm", "--dir", "apps/book-pdf-review/webapp", "dev", "--host", host, "--port", str(port)], env


def server_command(server: str, host: str, port: int, ui: str = "legacy", book_root: Path | None = None, selected_book_id: str | None = None) -> tuple[list[str], dict[str, str]]:
    env = dict(os.environ)
    selected_root = (book_root or DEFAULT_BOOK_ROOT).resolve()
    book_id = selected_book_id or selected_root.name
    env.update({
        "PDF_REVIEW_BOOK_ROOT": str(selected_root),
        "PDF_REVIEW_BOOK_ID": book_id,
        "PDF_REVIEW_PUBLIC_ROOT": str(TOOL_ROOT / "public" / book_id),
    })
    if server == "hono":
        env.update({"HOST": host, "PORT": str(port), "PDF_REVIEW_REPO_ROOT": str(REPO_ROOT), "PDF_REVIEW_UI": ui})
        env_file_args = ["--env-file=.env"] if (REPO_ROOT / ".env").is_file() else []
        return ["node", *env_file_args, str(CHAT_SERVER.relative_to(REPO_ROOT))], env
    return [sys.executable, "apps/book-pdf-review/scripts/dev_server.py", "--host", host, "--port", str(port)], env


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Launch PDF Review against one explicit book project.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--server", choices=("python", "hono"), default="hono", help="Server boundary. Hono is the validated default; Python remains the explicit rollback.")
    parser.add_argument("--ui", choices=("webapp", "legacy"), default=None, help="Front to serve. The Plannotator-style webapp (T14) is the default under --server hono; --ui legacy is the explicit, tested rollback to the vanilla viewer. Defaults to legacy under --server python, which has no webapp integration.")
    parser.add_argument("--book-root", type=Path, default=DEFAULT_BOOK_ROOT, help="Explicit book project root (default: the current book).")
    parser.add_argument("--pdf", type=Path, default=None, help="Explicit PDF to review instead of rebuilding the selected book.")
    parser.add_argument("--build", action="store_true", help="Explicitly request the canonical manuscript build (also the default).")
    parser.add_argument("--no-open", action="store_true", help="Do not open the viewer URL in the default browser.")
    parser.add_argument("--skip-chat-build", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--dev", action="store_true", help="Run the webapp through Vite with HMR and proxy the Hono API.")
    args = parser.parse_args(argv)
    if args.ui is None:
        args.ui = "legacy" if args.server == "python" else "webapp"
    if args.port < 1 or args.port > 65_535:
        parser.error("--port must be between 1 and 65535")
    if args.dev and (args.server != "hono" or args.ui != "webapp"):
        parser.error("--dev requires the Hono server and webapp UI")
    if args.skip_chat_build and args.server != "hono":
        parser.error("--skip-chat-build only applies to --server hono")
    if args.ui == "webapp" and args.server != "hono":
        parser.error("--ui webapp requires --server hono (the Python fallback has no webapp integration)")
    return args


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    processes: list[subprocess.Popen[bytes]] = []
    process: subprocess.Popen[bytes] | None = None
    previous_sigterm = signal.getsignal(signal.SIGTERM)

    def interrupt_on_sigterm(_signum: int, _frame: object) -> None:
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt_on_sigterm)
    try:
        api_port = args.port + 1 if args.dev else args.port
        if args.dev:
            cleanup_stale_dev_processes(args.host, [args.port, api_port])
        if args.dev and api_port > 65_535:
            raise LaunchError("--dev requires a UI port below 65535")
        ensure_port_available(args.host, args.port)
        if args.dev:
            ensure_port_available(args.host, api_port)
        book_root = args.book_root.expanduser().resolve()
        if not book_root.is_dir():
            raise LaunchError(f"Book root does not exist: {book_root}")
        payload = prepare_assets(args.pdf, args.build, book_root)
        if args.server == "hono" and not args.skip_chat_build:
            ensure_hono_workspace()
        if args.server == "hono":
            missing = [path for path in (CHAT_BUNDLE, CHAT_SERVER) if not path.is_file()]
            if missing:
                raise LaunchError("Hono assets are missing. Run without --skip-chat-build or use --server python.")
        if not args.dev and args.ui == "webapp" and not args.skip_chat_build:
            ensure_webapp_workspace()
        if not args.dev and args.ui == "webapp" and not WEBAPP_INDEX.is_file():
            raise LaunchError("Webapp assets are missing. Run without --skip-chat-build or use --ui legacy.")

        url = f"http://{args.host}:{args.port}/" if args.ui == "webapp" else f"http://{args.host}:{args.port}/legacy/index.html"
        health_url = f"http://{args.host}:{api_port}/__health" if args.server == "hono" else url
        if args.dev:
            command, env = server_command("hono", args.host, api_port, "legacy", book_root, str(payload.get("book_id", book_root.name)))
            print(f"Prepared PDF review assets from {payload.get('source_pdf', payload.get('mode'))}")
            print(f"Starting Hono API at http://{args.host}:{api_port}")
            api_process = subprocess.Popen(command, cwd=REPO_ROOT, env=env, start_new_session=(os.name == "posix"))
            processes.append(api_process)
            process = api_process
            wait_for_http(api_process, health_url)
            command, env = dev_webapp_command(args.host, args.port, api_port)
            print(f"Starting Vite webapp with HMR at {url}")
            process = subprocess.Popen(command, cwd=REPO_ROOT, env=env, start_new_session=(os.name == "posix"))
            processes.append(process)
            wait_for_http(process, url)
            print(f"PDF Review dev server is ready: {url}")
            if not args.no_open:
                webbrowser.open(url)
            print("HMR enabled. Press Ctrl-C to stop the servers.")
            return process.wait()

        command, env = server_command(args.server, args.host, args.port, args.ui, book_root, str(payload.get("book_id", book_root.name)))
        print(f"Prepared PDF review assets from {payload.get('source_pdf', payload.get('mode'))}")
        print(f"Starting {args.server.capitalize()} PDF Review ({args.ui}) at {url}")
        if args.server == "hono":
            chat_enabled = os.environ.get("PDF_REVIEW_CHAT_ENABLED", "true").strip().lower() not in ("0", "false", "off")
            print("Chat: Pi agent enabled (read/edit/rebuild on explicit request)" if chat_enabled else "Chat: disabled (PDF_REVIEW_CHAT_ENABLED is off)")
        process = subprocess.Popen(
            command,
            cwd=REPO_ROOT,
            env=env,
            start_new_session=(os.name == "posix"),
        )
        processes.append(process)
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
        for child in reversed(processes):
            stop_process_tree(child)
        signal.signal(signal.SIGTERM, previous_sigterm)


if __name__ == "__main__":
    raise SystemExit(main())
