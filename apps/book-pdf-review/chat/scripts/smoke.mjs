import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const temporaryDirectory = await mkdtemp(join(tmpdir(), "pdf-review-chat-smoke-"));
const child = spawn(process.execPath, ["dist/server/server.js"], {
  cwd: new URL("../", import.meta.url),
  env: {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: "0",
    PDF_REVIEW_REPO_ROOT: repoRoot,
    PDF_REVIEW_DATABASE_PATH: join(temporaryDirectory, "review.sqlite"),
  },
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

  const response = await fetch(`${url}/__health`);
  const payload = await response.json();
  if (!response.ok || payload.status !== "ok" || payload.service !== "pdf-review-gateway") {
    throw new Error(`unexpected health response ${response.status}: ${JSON.stringify(payload)}`);
  }
  const reviewResponse = await fetch(`${url}/__review/capabilities`);
  const reviewPayload = await reviewResponse.json();
  if (!reviewResponse.ok || reviewPayload.data?.schemaVersion !== 1 || reviewPayload.data?.actor?.type !== "human") {
    throw new Error(`unexpected Review API response ${reviewResponse.status}: ${JSON.stringify(reviewPayload)}`);
  }
  console.log(`PASS Hono gateway smoke: ${url}/__health + /__review/capabilities`);
} finally {
  if (child.exitCode === null) child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), delay(5_000)]);
  if (child.exitCode === null) child.kill("SIGKILL");
  await rm(temporaryDirectory, { recursive: true, force: true });
}
