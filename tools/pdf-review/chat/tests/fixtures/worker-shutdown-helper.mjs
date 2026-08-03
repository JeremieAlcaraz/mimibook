import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import { runWorkerProcess } from "../../dist/server/python-worker.js";

const pidFile = process.argv[2];
if (!pidFile) throw new Error("PID file argument is required");

const workerSource = `
  const { spawn } = require("node:child_process");
  const { writeFileSync } = require("node:fs");
  const child = spawn(
    process.execPath,
    ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"],
    { stdio: "ignore" },
  );
  writeFileSync(process.argv[1], String(child.pid));
  setInterval(() => {}, 1000);
`;

const controller = new AbortController();
const worker = runWorkerProcess({
  command: { executable: process.execPath, args: ["-e", workerSource, pidFile] },
  cwd: process.cwd(),
  signal: controller.signal,
  terminateGraceMs: 100,
});

for (let attempt = 0; attempt < 100; attempt += 1) {
  try {
    await readFile(pidFile, "utf8");
    break;
  } catch {
    await delay(10);
  }
}

controller.abort();
const result = await worker;
if (!result.aborted) throw new Error("Worker did not report cancellation");

// Do not add another referenced handle here. The SIGKILL escalation timer in
// runWorkerProcess must keep this helper alive long enough to clean the group.
