import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  FakeProposalWorkspace,
  ProposalConflictError,
  ProposalPreviewService,
  ProposalPublicationCoordinator,
  ProposalPermissionError,
  ProposalService,
  ProposalWorkspaceError,
} from "../dist/server/proposals/index.js";
import { openReviewStore } from "../dist/server/review/index.js";

const proposalId = "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const bookId = "le-monde-va-vite-pas-nous";
const baseCommit = "a".repeat(40);
const contentDigest = "b".repeat(64);
const human = { type: "human", id: "jeremie" };
const system = { type: "system", id: "fixture" };
const changedFiles = [`books/${bookId}/manuscript/chapters/04.md`];
const hash = (value) => createHash("sha256").update(value).digest("hex");

async function fixture(t, decorateWorkspace = (workspace) => workspace) {
  const root = await mkdtemp(join(tmpdir(), "mimibook-publication-"));
  const store = openReviewStore({ databasePath: join(root, "review.sqlite") });
  const service = new ProposalService({ store, now: () => "2026-09-13T10:00:00Z" });
  const baseWorkspace = new FakeProposalWorkspace(root);
  let proposal = service.createProposal({
    id: proposalId,
    idempotencyKey: "create-publication",
    title: "Shorten the chapter opening",
    bookId,
    baseCommit,
    createdBy: human,
    createdAt: "2026-09-13T09:00:00Z",
  }).proposal;
  proposal = service.transitionProposal(proposalId, { action: "start_editing", expectedVersion: proposal.version }, system, "start").proposal;
  await baseWorkspace.prepare({ proposalId, bookId, baseCommit, branch: proposal.branch });
  const diff = "diff --git a/chapter.md b/chapter.md\n-Long\n+Short\n";
  const diffSha256 = hash(diff);
  baseWorkspace.record({ proposalId, revision: 1, contentDigest, diffSha256, changedFiles, diff });
  proposal = service.transitionProposal(proposalId, {
    action: "record_revision", expectedVersion: proposal.version, contentDigest, changedFiles,
  }, system, "revision").proposal;
  proposal = service.transitionProposal(proposalId, { action: "start_rebuild", expectedVersion: proposal.version }, system, "rebuild").proposal;
  const publicRoot = join(root, proposalId, "apps", "book-pdf-review", "public", bookId);
  await mkdir(publicRoot, { recursive: true });
  const pdf = Buffer.from("fixture pdf");
  const sourceMap = Buffer.from('{"version":1}');
  await writeFile(join(publicRoot, "book.pdf"), pdf);
  await writeFile(join(publicRoot, "source-map.json"), sourceMap);
  const pdfSha256 = hash(pdf);
  const sourceMapSha256 = hash(sourceMap);
  proposal = service.transitionProposal(proposalId, {
    action: "record_preview",
    expectedVersion: proposal.version,
    revision: 1,
    contentDigest,
    diffSha256,
    changedFiles,
    pdf: { artifact: `apps/book-pdf-review/public/${bookId}/book.pdf`, sha256: pdfSha256 },
    sourceMap: { artifact: `apps/book-pdf-review/public/${bookId}/source-map.json`, sha256: sourceMapSha256 },
  }, system, "preview").proposal;
  const workspace = decorateWorkspace(baseWorkspace);
  const preview = new ProposalPreviewService({ store, workspace });
  const publication = new ProposalPublicationCoordinator({
    store,
    service,
    workspace,
    preview,
    repositoryUrl: "https://host.tailnet.example/jeremiealcaraz/mimibook",
  });
  const acceptance = {
    proposalId,
    expectedVersion: proposal.version,
    baseCommit,
    revision: 1,
    contentDigest,
    diffSha256,
    pdfSha256,
    sourceMapSha256,
    idempotencyKey: "accept-ui-fixture",
  };
  t.after(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  return { store, service, baseWorkspace, workspace, preview, publication, proposal, acceptance };
}

test("publishes the exact accepted preview once to its derived copilot branch", async (t) => {
  const { store, baseWorkspace, publication, acceptance } = await fixture(t);
  const first = await publication.acceptAndPublish(acceptance, human);
  assert.equal(first.proposal.status, "published");
  assert.match(first.proposal.branch, /^copilot\/review-/);
  assert.equal(first.proposal.approval.baseCommit, baseCommit);
  assert.equal(first.proposal.approval.pdfSha256, acceptance.pdfSha256);
  assert.match(first.proposal.publication.commit, /^[0-9a-f]{40}$/);
  assert.match(first.proposal.publication.commitUrl, /\/commit\/[0-9a-f]{40}$/);
  assert.match(first.proposal.publication.branchUrl, /\/src\/branch\/copilot\/review-/);
  assert.equal(first.proposal.publication.branch.includes("main"), false);
  assert.equal(await baseWorkspace.inspect(proposalId), null);

  const replay = await publication.acceptAndPublish(acceptance, human);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.proposal, store.getProposal(proposalId));
  assert.equal(replay.proposal.publication.commit, first.proposal.publication.commit);
});

test("rejects chat or agent actors and stale acceptance tokens", async (t) => {
  const { publication, acceptance } = await fixture(t);
  await assert.rejects(
    () => publication.acceptAndPublish(acceptance, { type: "agent", id: "chat-agent" }),
    ProposalPermissionError,
  );
});

test("rejects stale base, revision, content, diff, PDF, and source-map acceptance tokens", async (t) => {
  const { publication, acceptance } = await fixture(t);
  for (const patch of [
    { baseCommit: "c".repeat(40) },
    { revision: 2 },
    { contentDigest: "c".repeat(64) },
    { diffSha256: "c".repeat(64) },
    { pdfSha256: "c".repeat(64) },
    { sourceMapSha256: "c".repeat(64) },
    { expectedVersion: acceptance.expectedVersion - 1 },
  ]) {
    await assert.rejects(() => publication.acceptAndPublish({ ...acceptance, ...patch }, human), ProposalConflictError);
  }
});

test("keeps a failed push approved and retries the controller publication idempotently", async (t) => {
  let calls = 0;
  const { store, service, preview, publication, acceptance } = await fixture(t, (base) => ({
    prepare: (input) => base.prepare(input),
    inspect: (id, revision) => base.inspect(id, revision),
    publish: async (input) => {
      const result = await base.publish(input);
      calls += 1;
      if (calls === 1) throw new ProposalWorkspaceError("git_failed", "fixture network failure");
      return result;
    },
    discard: (id, status) => base.discard(id, status),
  }));
  await assert.rejects(() => publication.acceptAndPublish(acceptance, human), ProposalWorkspaceError);
  assert.equal(store.getProposal(proposalId).status, "approved");
  assert.equal(store.getProposal(proposalId).publication, null);
  const retryView = await preview.getPreview(proposalId, bookId);
  assert.equal(retryView.status, "approved");
  assert.equal(retryView.stale, false);
  assert.ok(retryView.artifacts);
  assert.throws(() => service.transitionProposal(
    proposalId,
    { action: "reject", expectedVersion: store.getProposal(proposalId).version, reason: "Cancel after commit attempt." },
    human,
    "unsafe-reject-after-approval",
  ), ProposalConflictError);

  const retried = await publication.acceptAndPublish({ ...acceptance, idempotencyKey: "new-browser-retry-key" }, human);
  assert.equal(retried.proposal.status, "published");
  assert.equal(retried.replayed, true);
  assert.equal(calls, 2);
});

test("serializes concurrent double-click publication attempts", async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { publication, acceptance } = await fixture(t, (base) => ({
    prepare: (input) => base.prepare(input),
    inspect: (id, revision) => base.inspect(id, revision),
    publish: async (input) => {
      await gate;
      return base.publish(input);
    },
    discard: (id, status) => base.discard(id, status),
  }));
  const first = publication.acceptAndPublish(acceptance, human);
  await new Promise((resolve) => setTimeout(resolve, 10));
  await assert.rejects(() => publication.acceptAndPublish(acceptance, human), /already being published/);
  release();
  assert.equal((await first).proposal.status, "published");
});

test("fails closed when controller publication evidence names main", async (t) => {
  const { store, publication, acceptance } = await fixture(t, (base) => ({
    prepare: (input) => base.prepare(input),
    inspect: (id, revision) => base.inspect(id, revision),
    publish: async (input) => ({ ...(await base.publish(input)), branch: "main" }),
    discard: (id, status) => base.discard(id, status),
  }));
  await assert.rejects(() => publication.acceptAndPublish(acceptance, human), ProposalConflictError);
  assert.equal(store.getProposal(proposalId).status, "approved");
  assert.equal(store.getProposal(proposalId).publication, null);
});
