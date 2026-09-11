import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  FakeProposalWorkspace,
  ProposalConflictError,
  ProposalExecutionCoordinator,
  ProposalService,
  ProposalWorkspaceError,
} from "../dist/server/proposals/index.js";
import { openReviewStore } from "../dist/server/review/index.js";

const proposalId = "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const secondProposalId = "prp_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const bookId = "le-monde-va-vite-pas-nous";
const baseCommit = "a".repeat(40);
const changedFiles = [`books/${bookId}/manuscript/chapters/04.md`];

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "mimibook-proposal-execution-"));
  const store = openReviewStore({ databasePath: join(root, "review.sqlite") });
  const service = new ProposalService({ store });
  const workspace = new FakeProposalWorkspace(root);
  const coordinator = new ProposalExecutionCoordinator({ store, service, workspace });
  t.after(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, store, service, workspace, coordinator };
}

function create(service, id = proposalId, selectedBookId = bookId) {
  return service.createProposal({
    id,
    idempotencyKey: `create-${id}`,
    title: "Canary proposal",
    bookId: selectedBookId,
    baseCommit,
    createdBy: { type: "human", id: "jeremie" },
    createdAt: "2026-09-10T12:00:00Z",
  }).proposal;
}

const successfulWorker = {
  returncode: 0,
  stdout: "ok",
  stderr: "",
  elapsedMs: 10,
  aborted: false,
  timedOut: false,
};

test("records edit and PDF evidence only on the matching proposal", async (t) => {
  const { root, store, service, workspace, coordinator } = await fixture(t);
  create(service);
  create(service, secondProposalId);
  const execution = await coordinator.begin(proposalId, bookId);
  const diff = "diff --git a/chapter.md b/chapter.md\n+Changed\n";
  workspace.record({
    proposalId,
    revision: 1,
    contentDigest: "b".repeat(64),
    diffSha256: createHash("sha256").update(diff).digest("hex"),
    changedFiles,
    diff,
  });
  await execution.lifecycle.recordEdit();
  assert.equal(store.getProposal(proposalId).revision, 1);
  assert.equal(store.getProposal(secondProposalId).revision, 0);

  await execution.lifecycle.startRebuild();
  const pdf = join(root, proposalId, "apps", "book-pdf-review", "public", bookId, "book.pdf");
  await mkdir(join(pdf, ".."), { recursive: true });
  await writeFile(pdf, "fixture pdf");
  await writeFile(join(pdf, "..", "source-map.json"), "{}");
  await execution.lifecycle.finishRebuild(successfulWorker);

  const completed = store.getProposal(proposalId);
  assert.equal(completed.status, "preview_ready");
  assert.equal(completed.preview.contentDigest, "b".repeat(64));
  assert.match(completed.preview.pdf.artifact, /^apps\/book-pdf-review\/public\//);
  assert.match(completed.preview.sourceMap.artifact, /source-map\.json$/);
  assert.equal(store.getProposal(secondProposalId).status, "draft");
  execution.release();
});

test("rejects missing books and concurrent turns for one proposal", async (t) => {
  const { service, coordinator } = await fixture(t);
  create(service);
  await assert.rejects(() => coordinator.begin(proposalId, "another-book"), ProposalConflictError);
  const first = await coordinator.begin(proposalId, bookId);
  await assert.rejects(() => coordinator.begin(proposalId, bookId), ProposalConflictError);
  first.release();
  const resumed = await coordinator.begin(proposalId, bookId);
  resumed.release();
});

test("marks bounded inspection failures as visible and non-approvable", async (t) => {
  const { store, service, workspace } = await fixture(t);
  create(service);
  const failingWorkspace = {
    prepare: (input) => workspace.prepare(input),
    inspect: async () => { throw new ProposalWorkspaceError("diff_too_large", "The proposal diff exceeds its size limit."); },
    discard: (id, status) => workspace.discard(id, status),
  };
  const coordinator = new ProposalExecutionCoordinator({ store, service, workspace: failingWorkspace });
  const execution = await coordinator.begin(proposalId, bookId);
  await assert.rejects(() => execution.lifecycle.recordEdit(), ProposalWorkspaceError);
  const failed = store.getProposal(proposalId);
  assert.equal(failed.status, "failed");
  assert.equal(failed.problem.code, "diff_too_large");
  assert.equal(failed.preview, null);
  execution.release();
});

test("marks a failed rebuild as non-approvable", async (t) => {
  const { store, service, workspace, coordinator } = await fixture(t);
  create(service);
  const execution = await coordinator.begin(proposalId, bookId);
  const diff = "diff --git a/chapter.md b/chapter.md\n+Failure\n";
  workspace.record({
    proposalId,
    revision: 1,
    contentDigest: "d".repeat(64),
    diffSha256: createHash("sha256").update(diff).digest("hex"),
    changedFiles,
    diff,
  });
  await execution.lifecycle.recordEdit();
  await execution.lifecycle.startRebuild();
  await execution.lifecycle.finishRebuild({ ...successfulWorker, returncode: 1, stderr: "fixture failure" });
  const failed = store.getProposal(proposalId);
  assert.equal(failed.status, "failed");
  assert.equal(failed.preview, null);
  assert.equal(failed.problem.code, "rebuild_failed");
  execution.release();
});
