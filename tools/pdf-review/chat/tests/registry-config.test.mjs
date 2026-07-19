import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const checkScript = new URL("../scripts/check-registry-config.mjs", import.meta.url);
const registryLine =
  "@jeremie:registry=http://host.tailnet.example:3000/api/packages/jeremiealcaraz/npm/";

test("registry validation rejects credentials without printing their value", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdf-review-registry-check-"));
  const npmrc = join(directory, ".npmrc");
  const sentinel = "DO_NOT_PRINT_THIS_TOKEN";
  await writeFile(npmrc, `${registryLine}\n//example.invalid/:_authToken=${sentinel}\n`, "utf8");

  try {
    const result = spawnSync(process.execPath, [checkScript.pathname], {
      encoding: "utf8",
      env: { ...process.env, PDF_REVIEW_NPMRC: npmrc },
    });
    const output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1);
    assert.match(output, /forbidden credential material/);
    assert.doesNotMatch(output, new RegExp(sentinel));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
