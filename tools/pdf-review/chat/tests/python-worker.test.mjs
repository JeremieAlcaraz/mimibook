import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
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

test("shutdown helper cannot exit before SIGKILL cleans a resistant descendant", async (t) => {
  if (process.platform === "win32") {
    t.skip("process-group assertion is POSIX-specific");
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "pdf-review-worker-tree-"));
  const pidFile = join(directory, "child.pid");
  t.after(() => rm(directory, { recursive: true, force: true }));

  const helper = spawn(
    process.execPath,
    [new URL("./fixtures/worker-shutdown-helper.mjs", import.meta.url).pathname, pidFile],
    { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  helper.stderr.setEncoding("utf8");
  helper.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const [code] = await once(helper, "exit");
  assert.equal(code, 0, stderr);

  const childPid = Number.parseInt(await readFile(pidFile, "utf8"), 10);
  assert.ok(Number.isSafeInteger(childPid), "descendant PID was not reported");
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (!(await processIsRunning(childPid))) return;
    await delay(10);
  }
  assert.fail(`descendant process ${childPid} remained alive after the shutdown helper exited`);
});
