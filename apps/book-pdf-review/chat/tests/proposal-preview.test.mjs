import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  FakeProposalWorkspace,
  ProposalConflictError,
  ProposalPreviewError,
  ProposalPreviewService,
  ProposalService,
  proposalWorkspaceRevisionSchema,
} from "../dist/server/proposals/index.js";
import { openReviewStore } from "../dist/server/review/index.js";

const proposalId = "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const bookId = "le-monde-va-vite-pas-nous";
const baseCommit = "a".repeat(40);
const contentDigest = "b".repeat(64);
const changedFiles = [`books/${bookId}/manuscript/chapters/04.md`];
const human = { type: "human", id: "jeremie" };
const system = { type: "system", id: "preview-test" };

const hash = (value) => createHash("sha256").update(value).digest("hex");

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "mimibook-preview-"));
  const store = openReviewStore({ databasePath: join(root, "review.sqlite") });
  const service = new ProposalService({ store, now: () => "2026-09-12T10:00:00Z" });
  const workspace = new FakeProposalWorkspace(root);
  const previews = new ProposalPreviewService({ store, workspace });
  let proposal = service.createProposal({
    id: proposalId,
    idempotencyKey: "create-preview",
    title: "Preview a chapter change",
    bookId,
    baseCommit,
    createdBy: human,
    createdAt: "2026-09-12T09:00:00Z",
  }).proposal;
  proposal = service.transitionProposal(proposalId, { action: "start_editing", expectedVersion: proposal.version }, system, "start").proposal;
  await workspace.prepare({ proposalId, bookId, baseCommit, branch: proposal.branch });
  const diff = "diff --git a/chapter.md b/chapter.md\n-Hello\n+Bonjour\n";
  workspace.record({ proposalId, revision: 1, contentDigest, diffSha256: hash(diff), changedFiles, diff });
  proposal = service.transitionProposal(proposalId, {
    action: "record_revision",
    expectedVersion: proposal.version,
    contentDigest,
    changedFiles,
  }, system, "revision").proposal;
  const publicRoot = join(root, proposalId, "apps", "book-pdf-review", "public", bookId);
  await mkdir(publicRoot, { recursive: true });
  const pdf = Buffer.from("fixture pdf");
  const sourceMap = Buffer.from('{"version":1}');
  await writeFile(join(publicRoot, "book.pdf"), pdf);
  await writeFile(join(publicRoot, "source-map.json"), sourceMap);
  proposal = service.transitionProposal(proposalId, { action: "start_rebuild", expectedVersion: proposal.version }, system, "rebuild").proposal;
  proposal = service.transitionProposal(proposalId, {
    action: "record_preview",
    expectedVersion: proposal.version,
    revision: 1,
    contentDigest,
    diffSha256: hash(diff),
    changedFiles,
    pdf: { artifact: `apps/book-pdf-review/public/${bookId}/book.pdf`, sha256: hash(pdf) },
    sourceMap: { artifact: `apps/book-pdf-review/public/${bookId}/source-map.json`, sha256: hash(sourceMap) },
  }, system, "preview").proposal;
  t.after(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, store, service, workspace, previews, proposal, diff, pdf, sourceMap, publicRoot };
}

test("returns a bounded diff and revision-locked artifact URLs", async (t) => {
  const { previews, proposal, diff } = await fixture(t);
  const view = await previews.getPreview(proposalId, bookId);
  assert.equal(view.diff, diff);
  assert.equal(view.stale, false);
  assert.equal(view.revision, 1);
  assert.deepEqual(view.changedFiles, changedFiles);
  assert.match(view.artifacts.pdf.url, new RegExp(`${proposalId}/artifacts/pdf`));
  assert.equal(JSON.stringify(view).includes("/tmp/"), false);

  const artifact = await previews.readArtifact(proposalId, bookId, "pdf", {
    revision: 1,
    contentDigest,
    diffSha256: proposal.preview.diffSha256,
  });
  assert.equal(artifact.contentType, "application/pdf");
  assert.equal(Buffer.from(artifact.bytes).toString(), "fixture pdf");
  await assert.rejects(
    () => previews.readArtifact(proposalId, bookId, "pdf", {
      revision: 1,
      contentDigest,
      diffSha256: "f".repeat(64),
    }),
    ProposalConflictError,
  );
});

test("never presents stale workspace content as the current preview", async (t) => {
  const { previews, workspace, proposal, store } = await fixture(t);
  const newerDiff = "diff --git a/chapter.md b/chapter.md\n+Unrecorded\n";
  workspace.record({
    proposalId,
    revision: 1,
    contentDigest: "c".repeat(64),
    diffSha256: hash(newerDiff),
    changedFiles,
    diff: newerDiff,
  });
  const view = await previews.getPreview(proposalId, bookId);
  assert.equal(view.stale, true);
  assert.equal(view.diff, null);
  assert.equal(view.artifacts, null);
  await assert.rejects(
    () => previews.readArtifact(proposalId, bookId, "pdf", {
      revision: 1,
      contentDigest,
      diffSha256: proposal.preview.diffSha256,
    }),
    ProposalConflictError,
  );

  const original = await workspace.inspect(proposalId, 1);
  const wrongBase = new ProposalPreviewService({
    store,
    workspace: {
      prepare: (input) => workspace.prepare(input),
      inspect: async () => ({ ...original, baseCommit: "d".repeat(40) }),
      discard: (id, status) => workspace.discard(id, status),
    },
  });
  assert.equal((await wrongBase.getPreview(proposalId, bookId)).stale, true);
});

test("rejects an invalid source map before it reaches the browser", async (t) => {
  const { previews, proposal, publicRoot } = await fixture(t);
  await writeFile(join(publicRoot, "source-map.json"), "not json");
  await assert.rejects(
    () => previews.readArtifact(proposalId, bookId, "source-map", {
      revision: 1,
      contentDigest,
      diffSha256: proposal.preview.diffSha256,
    }),
    (error) => error instanceof ProposalPreviewError && error.code === "artifact_invalid",
  );
});

test("rejects missing artifacts and binary or oversized diff evidence", async (t) => {
  const { previews, proposal, publicRoot, root } = await fixture(t);
  await unlink(join(publicRoot, "book.pdf"));
  await assert.rejects(
    () => previews.readArtifact(proposalId, bookId, "pdf", {
      revision: 1,
      contentDigest,
      diffSha256: proposal.preview.diffSha256,
    }),
    (error) => error instanceof ProposalPreviewError && error.code === "artifact_missing",
  );
  const outside = join(root, "outside.pdf");
  await writeFile(outside, "fixture pdf");
  await symlink(outside, join(publicRoot, "book.pdf"));
  await assert.rejects(
    () => previews.readArtifact(proposalId, bookId, "pdf", {
      revision: 1,
      contentDigest,
      diffSha256: proposal.preview.diffSha256,
    }),
    (error) => error instanceof ProposalPreviewError && error.code === "artifact_forbidden",
  );
  const binary = "Binary files a/image.png and b/image.png differ";
  assert.equal(proposalWorkspaceRevisionSchema.safeParse({
    proposalId,
    baseCommit,
    branch: proposal.branch,
    revision: 1,
    contentDigest,
    diffSha256: hash(binary),
    changedFiles,
    diff: binary,
  }).success, false);
  const huge = "x".repeat(524_289);
  assert.equal(proposalWorkspaceRevisionSchema.safeParse({
    proposalId,
    baseCommit,
    branch: proposal.branch,
    revision: 1,
    contentDigest,
    diffSha256: hash(huge),
    changedFiles,
    diff: huge,
  }).success, false);
});
