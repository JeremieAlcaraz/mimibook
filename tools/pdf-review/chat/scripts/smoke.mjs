import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const child = spawn(process.execPath, ["dist/server/server.js"], {
  cwd: new URL("../", import.meta.url),
  env: { ...process.env, HOST: "127.0.0.1", PORT: "0" },
  stdio: ["ignore", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
child.stdout.setEncoding("utf8");
child.stderr.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  stdout += chunk;
});
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});

try {
  const deadline = Date.now() + 10_000;
  let url;
  while (Date.now() < deadline) {
    const match = stdout.match(/listening on (http:\/\/[^\s]+)/);
    if (match) {
      url = match[1];
      break;
    }
    if (child.exitCode !== null) {
      throw new Error(`server exited with ${child.exitCode}: ${stderr || stdout}`);
    }
    await delay(50);
  }
  if (!url) throw new Error(`server did not report its URL: ${stderr || stdout}`);

  const response = await fetch(`${url}/__workspace-health`);
  const payload = await response.json();
  if (!response.ok || payload.status !== "ok" || payload.phase !== "scaffold") {
    throw new Error(`unexpected health response ${response.status}: ${JSON.stringify(payload)}`);
  }
  console.log(`PASS workspace server smoke: ${url}/__workspace-health`);
} finally {
  if (child.exitCode === null) child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), delay(5_000)]);
  if (child.exitCode === null) child.kill("SIGKILL");
}
