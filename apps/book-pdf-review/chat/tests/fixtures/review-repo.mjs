import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const TEST_SOURCE_BLOCK_ID = "review-fixture-b0001";

export async function createReviewRepo(t) {
  const root = await mkdtemp(join(tmpdir(), "pdf-review-runtime-"));
  await mkdir(join(root, "apps/book-pdf-review/public"), { recursive: true });
  await mkdir(join(root, "book/manuscript/chapters"), { recursive: true });
  await mkdir(join(root, "book/project"), { recursive: true });
  await writeFile(join(root, "book/manuscript/chapters/chapter.md"), "# Chapitre fixture\n\nTexte Markdown canonique.\n");
  await writeFile(join(root, "book/project/workflows.md"), "---\ncurrent_phase: review\nactive_workflow: review-with-annotation-batches\ndisabled_workflow: autonomous-writing\n---\n\n## Phase active : review\n\nL'humain conserve le déclenchement et la validation finale.\n\n## Autre section\n");
  await writeFile(join(root, "book/project/voice.md"), "# book/project/voice.md — Voix d'écriture\n\nUne voix directe et tendre.\n");
  await writeFile(join(root, "apps/book-pdf-review/public/source-map.json"), JSON.stringify({
    blocks: [{
      id: TEST_SOURCE_BLOCK_ID,
      file: "book/manuscript/chapters/chapter.md",
      line_start: 3,
      line_end: 3,
    }],
  }));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
