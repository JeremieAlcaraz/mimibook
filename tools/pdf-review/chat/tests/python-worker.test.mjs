import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { runWorkerProcess } from "../dist/server/python-worker.js";

const nodeCommand = (source, args = []) => ({ executable: process.execPath, args: ["-e", source, ...args] });

async function processIsRunning(pid) {
  try {
    process.kill(pid, 0);
    if (process.platform === "linux") {
      const fields = (await readFile(`/proc/${pid}/stat`, "utf8")).split(" ");
      if (fields[2] === "Z") return false;
    }
    return true;
  } catch (error) {
    if (error.code === "ESRCH" || error.code === "ENOENT") return false;
    throw error;
  }
}

test("worker captures stdout, stderr, return code, and cwd", async () => {
  const result = await runWorkerProcess({
    command: nodeCommand('console.log(process.cwd()); console.error("warning")'),
    cwd: process.cwd(),
  });
  assert.equal(result.returncode, 0);
  assert.match(result.stdout, new RegExp(process.cwd().replaceAll("\\", "\\\\")));
  assert.equal(result.stderr, "warning\n");
  assert.equal(result.aborted, false);
  assert.equal(result.timedOut, false);
});

test("worker timeout terminates the process", async () => {
  const result = await runWorkerProcess({
    command: nodeCommand("setInterval(() => {}, 1000)"),
    cwd: process.cwd(),
    timeoutMs: 50,
    terminateGraceMs: 50,
  });
  assert.equal(result.timedOut, true);
  assert.equal(result.aborted, false);
  assert.ok(result.elapsedMs < 2_000);
});

test("abort terminates the process tree without leaving the direct descendant", async (t) => {
  if (process.platform === "win32") {
    t.skip("process-group assertion is POSIX-specific");
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "pdf-review-worker-tree-"));
  const pidFile = join(directory, "child.pid");
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = `
    const { spawn } = require("node:child_process");
    const { writeFileSync } = require("node:fs");
    const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: "ignore" });
    writeFileSync(process.argv[1], String(child.pid));
    setInterval(() => {}, 1000);
  `;
  const controller = new AbortController();
  const promise = runWorkerProcess({
    command: nodeCommand(source, [pidFile]),
    cwd: process.cwd(),
    signal: controller.signal,
    terminateGraceMs: 50,
  });

  let childPid;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      childPid = Number.parseInt(await readFile(pidFile, "utf8"), 10);
      break;
    } catch {
      await delay(10);
    }
  }
  assert.ok(Number.isSafeInteger(childPid), "descendant PID was not reported");
  controller.abort();
  const result = await promise;
  assert.equal(result.aborted, true);

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (!(await processIsRunning(childPid))) return;
    await delay(10);
  }
  assert.fail(`descendant process ${childPid} remained alive`);
});
