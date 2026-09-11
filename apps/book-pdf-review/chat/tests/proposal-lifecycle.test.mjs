import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  FakeProposalWorkspace,
  ProposalConflictError,
  ProposalPermissionError,
  ProposalService,
  proposalSchema,
} from "../dist/server/proposals/index.js";
import { openReviewStore } from "../dist/server/review/index.js";

const proposalId = "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const secondProposalId = "prp_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const human = { type: "human", id: "jeremie" };
const agent = { type: "agent", id: "pi" };
const baseCommit = "a".repeat(40);
const contentDigest = "b".repeat(64);
const secondDigest = "c".repeat(64);
const diff = "diff --git a/chapter.md b/chapter.md\n+Changed\n";
const diffSha256 = createHash("sha256").update(diff).digest("hex");
const pdfSha256 = "e".repeat(64);
const sourceMapSha256 = "f".repeat(64);
const changedFiles = ["books/le-monde-va-vite-pas-nous/manuscript/chapters/04.md"];

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "mimibook-proposals-"));
  const databasePath = join(directory, "review.sqlite");
  const store = openReviewStore({ databasePath });
  let tick = 0;
  const service = new ProposalService({
    store,
    now: () => `2026-08-03T12:00:${String(++tick).padStart(2, "0")}Z`,
  });
  t.after(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { directory, databasePath, store, service };
}

function create(service, id = proposalId) {
  return service.createProposal({
    id,
    idempotencyKey: `create-${id}`,
    title: "Clarify chapter four opening",
    bookId: "le-monde-va-vite-pas-nous",
    baseCommit,
    createdBy: human,
    createdAt: "2026-08-03T12:00:00Z",
  }).proposal;
}

function transition(service, id, action, actor, key) {
  return service.transitionProposal(id, action, actor, key);
}

function reachPreview(service, id = proposalId) {
  let proposal = create(service, id);
  proposal = transition(service, id, { action: "start_editing", expectedVersion: proposal.version }, agent, `${id}-start`).proposal;
  proposal = transition(service, id, {
    action: "record_revision",
    expectedVersion: proposal.version,
    contentDigest,
    changedFiles,
  }, agent, `${id}-revision`).proposal;
  proposal = transition(service, id, { action: "start_rebuild", expectedVersion: proposal.version }, agent, `${id}-rebuild`).proposal;
  return transition(service, id, {
    action: "record_preview",
    expectedVersion: proposal.version,
    revision: proposal.revision,
    contentDigest,
    diffSha256,
    changedFiles,
    pdf: { artifact: `proposals/${id}/revision-1/book.pdf`, sha256: pdfSha256 },
    sourceMap: { artifact: `proposals/${id}/revision-1/source-map.json`, sha256: sourceMapSha256 },
  }, agent, `${id}-preview`).proposal;
}

test("runs the guarded proposal lifecycle and publishes only the approved preview", async (t) => {
  const { store, service } = await fixture(t);
  let proposal = reachPreview(service);
  assert.equal(proposal.status, "preview_ready");
  assert.equal(proposal.revision, 1);
  assert.equal(proposal.preview.diffSha256, diffSha256);

  assert.throws(() => transition(service, proposalId, {
    action: "approve",
    expectedVersion: proposal.version,
    revision: proposal.revision,
    contentDigest,
    previewDiffSha256: "f".repeat(64),
    baseCommit,
    pdfSha256,
    sourceMapSha256,
    acceptanceKey: "wrong-preview",
  }, human, "wrong-preview"), ProposalConflictError);

  const approvalRequest = {
    action: "approve",
    expectedVersion: proposal.version,
    revision: proposal.revision,
    contentDigest,
    previewDiffSha256: diffSha256,
    baseCommit,
    pdfSha256,
    sourceMapSha256,
    acceptanceKey: "approve-1",
  };
  const approved = transition(service, proposalId, approvalRequest, human, "approve-1");
  assert.equal(approved.proposal.status, "approved");
  assert.equal(approved.proposal.approval.revision, 1);

  const replay = transition(service, proposalId, approvalRequest, human, "approve-1");
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.proposal, approved.proposal);

  proposal = transition(service, proposalId, {
    action: "publish",
    expectedVersion: approved.proposal.version,
    commit: "1".repeat(40),
    pullRequestUrl: "https://host.tailnet.example/jeremiealcaraz/mimibook/pulls/42",
  }, agent, "publish-1").proposal;
  assert.equal(proposal.status, "published");
  assert.match(proposal.branch, /^copilot\/review-/);
  assert.equal(proposal.publication.branch, proposal.branch);
  assert.equal(store.listProposalTransitions(proposalId).length, 6);
});

test("rejects and regenerates without publication, then invalidates old preview evidence", async (t) => {
  const { service } = await fixture(t);
  let proposal = reachPreview(service, secondProposalId);
  proposal = transition(service, secondProposalId, {
    action: "reject",
    expectedVersion: proposal.version,
    reason: "Try a shorter formulation.",
  }, human, "reject-1").proposal;
  assert.equal(proposal.status, "rejected");
  assert.equal(proposal.publication, null);

  proposal = transition(service, secondProposalId, {
    action: "regenerate",
    expectedVersion: proposal.version,
  }, human, "regenerate-1").proposal;
  assert.equal(proposal.status, "editing");
  assert.equal(proposal.preview, null);

  proposal = transition(service, secondProposalId, {
    action: "record_revision",
    expectedVersion: proposal.version,
    contentDigest: secondDigest,
    changedFiles,
  }, agent, "revision-2").proposal;
  assert.equal(proposal.revision, 2);
  assert.equal(proposal.contentDigest, secondDigest);
  assert.equal(proposal.preview, null);
  assert.equal(proposal.approval, null);
});

test("fails closed on stale versions, reused idempotency keys, actors, and invalid transitions", async (t) => {
  const { service } = await fixture(t);
  const draft = create(service);
  assert.throws(() => transition(service, proposalId, {
    action: "start_editing",
    expectedVersion: draft.version,
  }, human, "human-start"), ProposalPermissionError);

  const editing = transition(service, proposalId, {
    action: "start_editing",
    expectedVersion: draft.version,
  }, agent, "start").proposal;

  assert.throws(() => transition(service, proposalId, {
    action: "start_rebuild",
    expectedVersion: editing.version,
  }, agent, "empty-rebuild"), /without changes/);
  assert.throws(() => transition(service, proposalId, {
    action: "record_revision",
    expectedVersion: draft.version,
    contentDigest,
    changedFiles,
  }, agent, "stale-version"), /expected version/);
  assert.throws(() => transition(service, proposalId, {
    action: "record_revision",
    expectedVersion: editing.version,
    contentDigest,
    changedFiles,
  }, agent, "start"), /already used/);
});

test("persists proposals and their immutable transition snapshots across restart", async (t) => {
  const { databasePath, store, service } = await fixture(t);
  const preview = reachPreview(service);
  store.close();

  const reopened = openReviewStore({ databasePath });
  t.after(() => reopened.close());
  assert.deepEqual(reopened.getProposal(proposalId), preview);
  const transitions = reopened.listProposalTransitions(proposalId);
  assert.equal(transitions.length, 4);
  assert.equal(transitions[0].resultingProposal.status, "editing");
  assert.equal(transitions.at(-1).resultingProposal.status, "preview_ready");
});

test("keeps fake proposal workspaces isolated and opaque", async () => {
  const workspace = new FakeProposalWorkspace();
  await workspace.prepare({ proposalId, bookId: "le-monde-va-vite-pas-nous", baseCommit, branch: "copilot/review-01arz3ndektsv4rrffq69g5fav" });
  await workspace.prepare({ proposalId: secondProposalId, bookId: "le-monde-va-vite-pas-nous", baseCommit, branch: "copilot/review-01arz3ndektsv4rrffq69g5faw" });
  workspace.record({ proposalId, revision: 1, contentDigest, diffSha256, changedFiles, diff });
  const secondDiff = "diff --git a/reader.typ b/reader.typ\n+Changed\n";
  workspace.record({
    proposalId: secondProposalId,
    revision: 1,
    contentDigest: secondDigest,
    diffSha256: createHash("sha256").update(secondDiff).digest("hex"),
    changedFiles: ["books/le-monde-va-vite-pas-nous/publication/reader.typ"],
    diff: secondDiff,
  });
  assert.equal((await workspace.inspect(proposalId)).contentDigest, contentDigest);
  assert.equal((await workspace.inspect(secondProposalId)).contentDigest, secondDigest);
  await workspace.discard(proposalId);
  assert.equal(await workspace.inspect(proposalId), null);
  assert.equal((await workspace.inspect(secondProposalId)).contentDigest, secondDigest);
});

test("schema rejects host paths and publication on main", () => {
  const proposal = {
    schemaVersion: 1,
    id: proposalId,
    title: "Unsafe",
    bookId: "le-monde-va-vite-pas-nous",
    baseCommit,
    branch: "main",
    status: "draft",
    version: 1,
    revision: 0,
    contentDigest: null,
    changedFiles: [],
    preview: null,
    approval: null,
    publication: null,
    problem: null,
    rejectionReason: null,
    createdBy: human,
    createdAt: "2026-08-03T12:00:00Z",
    updatedAt: "2026-08-03T12:00:00Z",
  };
  assert.equal(proposalSchema.safeParse(proposal).success, false);
  assert.equal(proposalSchema.safeParse({ ...proposal, branch: "copilot/review-safe", changedFiles: ["/srv/mimibook/secret"] }).success, false);
});
