import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

test("gateway keeps health and static routes when Review persistence cannot open", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdf-review-unavailable-store-"));
  const child = spawn(process.execPath, ["dist/server/server.js"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      PDF_REVIEW_REPO_ROOT: repoRoot,
      PDF_REVIEW_DATABASE_PATH: directory,
      OPENAI_API_KEY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });

  try {
    const deadline = Date.now() + 10_000;
    let url;
    while (Date.now() < deadline) {
      url = stdout.match(/listening on (http:\/\/[^\s]+)/)?.[1];
      if (url) break;
      if (child.exitCode !== null) throw new Error(`gateway exited: ${stderr || stdout}`);
      await delay(50);
    }
    assert.ok(url, stderr || stdout);
    assert.equal((await fetch(`${url}/__health`)).status, 200);
    assert.equal((await fetch(`${url}/public/index.html`)).status, 200);
    const review = await fetch(`${url}/__review/capabilities`);
    assert.equal(review.status, 503);
    assert.deepEqual(await review.json(), {
      error: { code: "review_unavailable", message: "The Review Core API is temporarily unavailable." },
    });
    assert.match(stderr, /Review Core persistence is unavailable/);
    assert.doesNotMatch(stderr, new RegExp(directory.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), delay(5_000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
    await rm(directory, { recursive: true, force: true });
  }
});
