#!/usr/bin/env python3
"""Executable contracts for the PDF Review Hono/Python launcher boundary."""
from __future__ import annotations

import contextlib
import importlib.util
import io
import os
import signal
import socket
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "launch.py"
SPEC = importlib.util.spec_from_file_location("pdf_review_launch", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"Could not load {SCRIPT}")
launch = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(launch)


class FakeProcess:
    def __init__(self, returncode: int = 0) -> None:
        self.pid = 4242
        self.returncode: int | None = None
        self.final_returncode = returncode
        self.wait_calls = 0

    def poll(self) -> int | None:
        return self.returncode

    def wait(self, timeout: float | None = None) -> int:
        self.wait_calls += 1
        self.returncode = self.final_returncode
        return self.final_returncode


class LaunchContractTest(unittest.TestCase):
    def test_hono_is_default_and_python_remains_explicit_rollback(self) -> None:
        self.assertEqual(launch.parse_args([]).server, "hono")
        self.assertEqual(launch.parse_args(["--server", "python"]).server, "python")
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            launch.parse_args(["--port", "0"])

    def test_webapp_is_default_and_legacy_remains_explicit_rollback(self) -> None:
        self.assertEqual(launch.parse_args([]).ui, "webapp")
        self.assertEqual(launch.parse_args(["--ui", "legacy"]).ui, "legacy")

    def test_dev_mode_requires_hono_webapp(self) -> None:
        self.assertTrue(launch.parse_args(["--dev"]).dev)
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            launch.parse_args(["--dev", "--server", "python"])
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            launch.parse_args(["--dev", "--ui", "legacy"])

    def test_ui_webapp_requires_the_hono_server(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            launch.parse_args(["--server", "python", "--ui", "webapp"])
        # Explicit legacy alongside the Python fallback stays valid.
        self.assertEqual(launch.parse_args(["--server", "python", "--ui", "legacy"]).ui, "legacy")

    def test_dev_webapp_command_configures_api_proxy(self) -> None:
        command, env = launch.dev_webapp_command("127.0.0.1", 8765, 8766)
        self.assertEqual(command[-2:], ["--port", "8765"])
        self.assertEqual(env["PDF_REVIEW_API_TARGET"], "http://127.0.0.1:8766")

    def test_server_command_passes_the_ui_mode_to_the_hono_gateway(self) -> None:
        _, webapp_env = launch.server_command("hono", "127.0.0.1", 8765, "webapp")
        self.assertEqual(webapp_env["PDF_REVIEW_UI"], "webapp")
        _, legacy_env = launch.server_command("hono", "127.0.0.1", 8765, "legacy")
        self.assertEqual(legacy_env["PDF_REVIEW_UI"], "legacy")
        # Defaults to legacy when the caller doesn't pass a ui mode explicitly.
        _, default_env = launch.server_command("hono", "127.0.0.1", 8765)
        self.assertEqual(default_env["PDF_REVIEW_UI"], "legacy")

    def test_webapp_workspace_installs_when_needed_and_builds_expected_assets(self) -> None:
        with tempfile.TemporaryDirectory(prefix="pdf-review-launch-webapp-") as directory:
            root = Path(directory)
            node_modules = root / "node_modules"
            index = root / "public-webapp" / "index.html"
            commands: list[list[str]] = []

            def completed(command: list[str], _label: str, env: dict[str, str]) -> None:
                self.assertEqual(env["NPM_CONFIG_USERCONFIG"], "/dev/null")
                commands.append(command)
                if command[-1] == "--frozen-lockfile":
                    node_modules.mkdir(parents=True)
                if command[-1] == "build":
                    index.parent.mkdir(parents=True)
                    index.write_text("<!doctype html>", encoding="utf-8")

            with (
                mock.patch.multiple(launch, WEBAPP_NODE_MODULES=node_modules, WEBAPP_INDEX=index),
                mock.patch.object(launch, "run_checked", side_effect=completed),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                launch.ensure_webapp_workspace()

            self.assertEqual(commands[0][-2:], ["install", "--frozen-lockfile"])
            self.assertEqual(commands[1][-1], "build")

    def test_webapp_workspace_reports_a_missing_build_output_clearly(self) -> None:
        with tempfile.TemporaryDirectory(prefix="pdf-review-launch-webapp-missing-") as directory:
            root = Path(directory)
            index = root / "public-webapp" / "index.html"
            node_modules = root / "node_modules"
            node_modules.mkdir(parents=True)
            with (
                mock.patch.multiple(launch, WEBAPP_NODE_MODULES=node_modules, WEBAPP_INDEX=index),
                mock.patch.object(launch, "run_checked"),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                with self.assertRaisesRegex(launch.LaunchError, "Webapp build did not produce"):
                    launch.ensure_webapp_workspace()

    def test_hono_workspace_reports_missing_tools_without_touching_python_fallback(self) -> None:
        with mock.patch.object(launch.shutil, "which", return_value=None):
            with self.assertRaisesRegex(launch.LaunchError, "Node.js 22.14.0 or newer is required"):
                launch.ensure_hono_workspace()

    def test_hono_workspace_rejects_node_older_than_review_store_requirement(self) -> None:
        with (
            mock.patch.object(launch.shutil, "which", return_value="/usr/bin/tool"),
            mock.patch.object(launch, "node_version", return_value=(22, 13, 9)),
            self.assertRaisesRegex(launch.LaunchError, "Node.js 22.14.0 or newer"),
        ):
            launch.ensure_hono_workspace()

    def test_hono_workspace_installs_when_needed_and_builds_expected_assets(self) -> None:
        with tempfile.TemporaryDirectory(prefix="pdf-review-launch-") as directory:
            root = Path(directory)
            node_modules = root / "node_modules"
            bundle = root / "public" / "chat-client.js"
            server = root / "dist" / "server.js"
            commands: list[list[str]] = []

            def completed(command: list[str], _label: str, env: dict[str, str]) -> None:
                self.assertEqual(env["NPM_CONFIG_USERCONFIG"], "/dev/null")
                commands.append(command)
                if command[-1] == "--frozen-lockfile":
                    node_modules.mkdir(parents=True)
                if command[-1] == "build":
                    bundle.parent.mkdir(parents=True)
                    server.parent.mkdir(parents=True)
                    bundle.write_text("bundle", encoding="utf-8")
                    server.write_text("server", encoding="utf-8")

            with (
                mock.patch.multiple(launch, CHAT_NODE_MODULES=node_modules, CHAT_BUNDLE=bundle, CHAT_SERVER=server),
                mock.patch.object(launch.shutil, "which", return_value="/usr/bin/tool"),
                mock.patch.object(launch, "node_version", return_value=(22, 14, 0)),
                mock.patch.object(launch, "run_checked", side_effect=completed),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                launch.ensure_hono_workspace()

            self.assertEqual(commands[0][-2:], ["install", "--frozen-lockfile"])
            self.assertEqual(commands[1][-1], "build")

    def test_stale_dev_cleanup_rejects_unrelated_listeners(self) -> None:
        with mock.patch.object(launch, "shutil") as shutil_mock:
            shutil_mock.which.return_value = "/usr/sbin/lsof"
            with (
                mock.patch.object(launch.subprocess, "run", side_effect=[
                    subprocess.CompletedProcess([], 0, stdout="1234\n", stderr=""),
                    subprocess.CompletedProcess([], 0, stdout="python unrelated.py", stderr=""),
                ]),
                self.assertRaisesRegex(launch.LaunchError, "unrelated process"),
            ):
                launch.cleanup_stale_dev_processes("127.0.0.1", [8766])

    def test_occupied_port_fails_before_server_start(self) -> None:
        with socket.socket() as occupied:
            occupied.bind(("127.0.0.1", 0))
            port = occupied.getsockname()[1]
            with self.assertRaisesRegex(launch.LaunchError, "address is unavailable"):
                launch.ensure_port_available("127.0.0.1", port)

    def test_server_commands_keep_python_fallback_and_server_only_hono_environment(self) -> None:
        python_command, _ = launch.server_command("python", "127.0.0.1", 8765)
        self.assertIn("dev_server.py", python_command[1])
        hono_command, hono_env = launch.server_command("hono", "127.0.0.1", 9876)
        self.assertEqual(hono_command[0], "node")
        self.assertEqual(hono_env["PORT"], "9876")
        self.assertEqual(hono_env["PDF_REVIEW_REPO_ROOT"], str(launch.REPO_ROOT))

    def test_only_hono_loads_the_root_env_file_without_reading_secret_values(self) -> None:
        with tempfile.TemporaryDirectory(prefix="pdf-review-env-") as directory:
            root = Path(directory)
            (root / ".env").write_text("OPENAI_API_KEY=hidden\nOPENAI_MODEL=gpt-fixture\n", encoding="utf-8")
            server = root / "apps/book-pdf-review/chat/dist/server/server.js"
            server.parent.mkdir(parents=True)
            server.write_text("", encoding="utf-8")
            with mock.patch.multiple(launch, REPO_ROOT=root, CHAT_SERVER=server):
                hono_command, _ = launch.server_command("hono", "127.0.0.1", 8765)
                python_command, _ = launch.server_command("python", "127.0.0.1", 8765)
                self.assertTrue(launch.env_file_declares("OPENAI_API_KEY"))
            self.assertIn("--env-file=.env", hono_command)
            self.assertNotIn("hidden", " ".join(hono_command))
            self.assertNotIn("--env-file=.env", python_command)

    def test_hono_opens_browser_only_after_healthcheck_and_stops_cleanly(self) -> None:
        process = FakeProcess()
        order: list[str] = []
        with (
            mock.patch.object(launch, "ensure_port_available"),
            mock.patch.object(launch, "prepare_assets", return_value={"mode": "fixture"}),
            mock.patch.object(launch, "ensure_hono_workspace"),
            mock.patch.object(launch, "ensure_webapp_workspace"),
            mock.patch.object(launch, "CHAT_BUNDLE", Path(__file__)),
            mock.patch.object(launch, "CHAT_SERVER", Path(__file__)),
            mock.patch.object(launch, "WEBAPP_INDEX", Path(__file__)),
            mock.patch.object(launch.subprocess, "Popen", return_value=process),
            mock.patch.object(launch, "wait_for_http", side_effect=lambda *_: order.append("ready")),
            mock.patch.object(launch.webbrowser, "open", side_effect=lambda *_: order.append("open")),
            mock.patch.object(launch, "stop_process_tree", side_effect=lambda *_: order.append("stop")),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            result = launch.main(["--server", "hono", "--build"])
        self.assertEqual(result, 0)
        self.assertEqual(order, ["ready", "open", "stop"])

    def test_python_fallback_never_requires_node_or_chat_assets(self) -> None:
        process = FakeProcess()
        with (
            mock.patch.object(launch, "ensure_port_available"),
            mock.patch.object(launch, "prepare_assets", return_value={"mode": "fixture"}),
            mock.patch.object(launch, "ensure_hono_workspace") as hono,
            mock.patch.object(launch, "ensure_webapp_workspace") as webapp,
            mock.patch.object(launch.subprocess, "Popen", return_value=process),
            mock.patch.object(launch, "wait_for_http"),
            mock.patch.object(launch, "stop_process_tree"),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            result = launch.main(["--server", "python", "--ui", "legacy", "--no-open"])
        self.assertEqual(result, 0)
        hono.assert_not_called()
        webapp.assert_not_called()

    @unittest.skipUnless(os.name == "posix", "process-group signals are POSIX-specific")
    def test_stop_process_tree_escalates_to_sigkill(self) -> None:
        process = FakeProcess()
        process.wait = mock.Mock(side_effect=[subprocess.TimeoutExpired("server", 1), 0])
        process.poll = mock.Mock(side_effect=[None, None])
        with mock.patch.object(launch.os, "killpg") as killpg:
            launch.stop_process_tree(process, timeout=0.01)
        self.assertEqual(killpg.call_args_list, [mock.call(4242, signal.SIGTERM), mock.call(4242, signal.SIGKILL)])


if __name__ == "__main__":
    unittest.main()
