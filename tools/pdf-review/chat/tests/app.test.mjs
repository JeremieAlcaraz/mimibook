import assert from "node:assert/strict";
import test from "node:test";

import { createApp } from "../dist/server/app.js";

test("the scaffold health endpoint is isolated and deterministic", async () => {
  const response = await createApp().request("http://localhost/__workspace-health");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json(?:;|$)/);
  assert.deepEqual(await response.json(), {
    status: "ok",
    workspace: "pdf-review-chat",
    phase: "scaffold",
  });
});

test("chat and rebuild routes are not introduced by the scaffold", async () => {
  const app = createApp();
  assert.equal((await app.request("http://localhost/__chat", { method: "POST" })).status, 404);
  assert.equal((await app.request("http://localhost/__rebuild", { method: "POST" })).status, 404);
});
