import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { editFileTool, readFileTool, rebuildTool } from "../dist/server/ai/tools.js";

async function tree(root, text) {
  const bookRoot = join(root, "books", "le-monde-va-vite-pas-nous");
  await mkdir(join(bookRoot, "manuscript", "chapters"), { recursive: true });
  await mkdir(join(bookRoot, "publication"), { recursive: true });
  await writeFile(join(bookRoot, "manuscript", "chapters", "04.md"), text);
  await writeFile(join(bookRoot, "publication", "reader.typ"), "reader\n");
  return bookRoot;
}

test("read edit and rebuild remain inside one proposal while the runtime mirror stays unchanged", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "mimibook-tool-routing-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const mirror = join(root, "runtime-mirror");
  const proposal = join(root, "workspaces", "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV");
  const mirrorBook = await tree(mirror, "runtime original\n");
  const proposalBook = await tree(proposal, "proposal original\n");
  const events = [];
  const context = {
    repoRoot: proposal,
    bookRoot: proposalBook,
    proposalLifecycle: {
      authorizeEdit: async () => { events.push("authorize"); },
      recordEdit: async () => { events.push("edit"); },
      startRebuild: async () => { events.push("start"); },
      finishRebuild: async (result) => { events.push(`finish:${result.returncode}`); },
    },
  };

  assert.equal((await readFileTool({ path: "manuscript/chapters/04.md" }, context)).content, "proposal original\n");
  await editFileTool({ path: "manuscript/chapters/04.md", oldString: "proposal original", newString: "proposal revised" }, context);
  await rebuildTool({
    command: {
      executable: process.execPath,
      args: ["-e", "require('fs').writeFileSync('workspace-rebuild-marker', process.cwd())"],
    },
  }, context);

  assert.equal(await readFile(join(proposalBook, "manuscript", "chapters", "04.md"), "utf8"), "proposal revised\n");
  assert.equal(await readFile(join(mirrorBook, "manuscript", "chapters", "04.md"), "utf8"), "runtime original\n");
  assert.equal(await readFile(join(proposal, "workspace-rebuild-marker"), "utf8"), await realpath(proposal));
  await assert.rejects(() => readFile(join(mirror, "workspace-rebuild-marker")));
  assert.deepEqual(events, ["authorize", "edit", "start", "finish:0"]);
});
