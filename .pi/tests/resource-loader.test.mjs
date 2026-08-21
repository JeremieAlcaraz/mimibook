import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { DefaultResourceLoader } from "../../apps/book-pdf-review/chat/node_modules/@earendil-works/pi-coding-agent/dist/index.js";
import { resolveActiveBookRoot } from "../extensions/book-workflow.mjs";

const repoRoot = resolve(import.meta.dirname, "../..");
async function loadProjectResources(cwd = repoRoot) {
  const agentDir = await mkdtemp(join(tmpdir(), "book-pi-agent-"));
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    additionalExtensionPaths: [resolve(cwd, ".pi/extensions/book-workflow.mjs")],
    additionalSkillPaths: [resolve(cwd, ".pi/skills")],
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload({ resolveProjectTrust: async () => true });
  return { loader, agentDir };
}

test("ResourceLoader discovers the product-owned book skill and extension", async () => {
  const { loader } = await loadProjectResources();
  const skills = loader.getSkills();
  assert.deepEqual(skills.diagnostics, []);
  assert.deepEqual(
    skills.skills.map((skill) => skill.name).sort(),
    ["book-workflow", "editorial-review", "evidence-review", "review-workflow", "voice-revision", "web-research"],
  );
  const extensions = loader.getExtensions();
  assert.deepEqual(extensions.errors, []);
  assert.ok(extensions.extensions.length >= 1);
});

test("book context accepts one project and rejects traversal or missing projects", async () => {
  const context = resolveActiveBookRoot(repoRoot, "books/le-monde-va-vite-pas-nous");
  assert.equal(context.bookId, "le-monde-va-vite-pas-nous");
  assert.match(context.registryPath, /build\/le-monde-va-vite-pas-nous\/book\.registry\.json$/);
  assert.throws(() => resolveActiveBookRoot(repoRoot, "../other-book"), /relative path inside/);
  assert.throws(() => resolveActiveBookRoot(repoRoot, "/tmp/book"), /relative path inside/);
  assert.throws(() => resolveActiveBookRoot(repoRoot, "tools"), /not a book project/);
});

test("a second book cannot escape the selected repository namespace", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "book-pi-fixture-"));
  await mkdir(join(fixture, "books", "alpha"), { recursive: true });
  await writeFile(join(fixture, "books", "alpha", "book.yaml"), "schemaVersion: 1\nid: alpha\n");
  const context = resolveActiveBookRoot(fixture, "books/alpha");
  assert.equal(context.bookId, "alpha");
  assert.throws(() => resolveActiveBookRoot(fixture, "books/alpha/../../outside"), /relative path inside/);
});
