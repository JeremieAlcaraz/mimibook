import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Hono } from "hono";
import { createMimibookLaunchpad } from "../dist/server/launchpad.js";

async function fixture({ liveMode = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), "mimibook-launchpad-"));
  const coverRoot = join(root, "cover");
  await mkdir(join(coverRoot, "assets"), { recursive: true });
  await writeFile(join(coverRoot, "index.html"), "<h1>Cover</h1>");
  const runtimes = [];
  for (const [id, title] of [["first", "Premier livre"], ["second", "Deuxième livre"]]) {
    const review = new Hono();
    review.get("/", (context) => context.text(`review:${id}`));
    review.get("/__build-status", (context) => context.json({ book: id }));
    const contextPath = join(root, `${id}.json`);
    await writeFile(contextPath, JSON.stringify({ book: id }));
    runtimes.push({ id, title, review, coverContextPath: contextPath });
  }
  return createMimibookLaunchpad({ runtimes, reviewWebappRoot: root, coverWebappRoot: coverRoot, liveMode });
}

test("launchpad selects one book for both tools", async () => {
  const app = await fixture();
  const home = await app.request("/");
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Premier livre/);
  assert.equal(await (await app.request("/review")).text(), "review:first");

  const selection = await app.request("/__select-book", {
    method: "POST",
    body: new URLSearchParams({ book: "second" }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });
  assert.equal(selection.status, 303);
  const cookie = selection.headers.get("set-cookie");
  assert.match(cookie ?? "", /mimibook-book=second/);

  const selectedHeaders = { cookie };
  assert.equal(await (await app.request("/review", { headers: selectedHeaders })).text(), "review:second");
  assert.deepEqual(await (await app.request("/__cover-context", { headers: selectedHeaders })).json(), { book: "second" });
  assert.deepEqual(await (await app.request("/__build-status", { headers: selectedHeaders })).json(), { book: "second" });
});

test("live launchpad keeps APIs on Hono and delegates tool routes to Vite", async () => {
  const app = await fixture({ liveMode: true });
  const health = await (await app.request("/__health")).json();
  assert.equal(health.mode, "live");

  const review = await app.request("/review");
  assert.equal(review.status, 307);
  assert.equal(review.headers.get("location"), "/review/");
  assert.equal((await app.request("/review/")).status, 502);

  const cover = await app.request("/cover");
  assert.equal(cover.status, 307);
  assert.equal(cover.headers.get("location"), "/cover/");
  assert.equal((await app.request("/cover/")).status, 502);

  assert.deepEqual(await (await app.request("/__cover-context")).json(), { book: "first" });
});

test("launchpad rejects an unknown book", async () => {
  const app = await fixture();
  const response = await app.request("/__select-book", {
    method: "POST",
    body: new URLSearchParams({ book: "missing" }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });
  assert.equal(response.status, 400);
});
