import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { FakeProposalWorkspace, ProposalPreviewService, ProposalPublicationCoordinator, ProposalService, ProposalWorkspaceError } from "../dist/server/proposals/index.js";
import {
  ReviewService,
  createReviewHttpApi,
  openReviewStore,
} from "../dist/server/review/index.js";

const proposalId = "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const human = { type: "human", id: "local-reviewer" };
const agent = { type: "agent", id: "pi" };
const now = "2026-08-03T12:00:00Z";

function canonicalProvider() {
  return {
    async sessionAnchors(pageCount) {
      return {
        pdf: { path: "build/book.pdf", sha256: "b".repeat(64), pageCount, byteSize: 42 },
        source: { gitCommit: "a".repeat(40), sourceMapVersion: 1, sourceMapSha256: "c".repeat(64) },
      };
    },
    async sourceCandidate() {
      throw new Error("not used by proposal endpoints");
    },
  };
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "mimibook-proposal-http-"));
  const store = openReviewStore({ databasePath: join(directory, "review.sqlite") });
  const reviewService = new ReviewService({ store, now: () => now });
  const proposalService = new ProposalService({ store, now: () => now });
  const proposalWorkspace = new FakeProposalWorkspace(directory);
  const proposalPreviewService = new ProposalPreviewService({ store, workspace: proposalWorkspace });
  const proposalPublicationCoordinator = new ProposalPublicationCoordinator({
    store,
    service: proposalService,
    workspace: proposalWorkspace,
    preview: proposalPreviewService,
    repositoryUrl: "https://host.tailnet.example/jeremiealcaraz/mimibook",
  });
  const makeApi = (actor) => createReviewHttpApi({
    store,
    service: reviewService,
    proposalService,
    proposalPreviewService,
    proposalPublicationCoordinator,
    proposalBookId: "le-monde-va-vite-pas-nous",
    canonical: canonicalProvider(),
    actor,
    now: () => now,
    createProposalId: () => proposalId,
  });
  t.after(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { store, proposalService, proposalWorkspace, humanApi: makeApi(human), agentApi: makeApi(agent) };
}

function jsonRequest(api, path, method, body) {
  return api.request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function createProposal(api) {
  return jsonRequest(api, "/proposals", "POST", {
    idempotencyKey: "create-http-1",
    title: "Clarify the chapter opening",
    pageCount: 82,
  });
}

test("creates, lists, reads, and rejects durable proposals through bounded HTTP schemas", async (t) => {
  const { humanApi } = await fixture(t);
  const createdResponse = await createProposal(humanApi);
  assert.equal(createdResponse.status, 201);
  const createdOutcome = (await createdResponse.json()).data;
  const created = createdOutcome.proposal;
  assert.equal(createdOutcome.replayed, false);
  assert.equal(created.id, proposalId);
  assert.equal(created.status, "draft");
  assert.match(created.branch, /^copilot\/review-/);
  assert.equal(JSON.stringify(created).includes("/srv/"), false);

  const replayResponse = await createProposal(humanApi);
  assert.equal(replayResponse.status, 200);
  const replay = (await replayResponse.json()).data;
  assert.equal(replay.replayed, true);
  assert.equal(replay.proposal.id, proposalId);

  const conflictingReplay = await jsonRequest(humanApi, "/proposals", "POST", {
    idempotencyKey: "create-http-1",
    title: "A different proposal",
    pageCount: 82,
  });
  assert.equal(conflictingReplay.status, 409);

  const listed = await humanApi.request("http://localhost/proposals");
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).data.length, 1);

  const read = await humanApi.request(`http://localhost/proposals/${proposalId}`);
  assert.equal(read.status, 200);
  assert.equal((await read.json()).data.baseCommit, "a".repeat(40));

  const rejected = await jsonRequest(humanApi, `/proposals/${proposalId}/actions`, "POST", {
    idempotencyKey: "reject-http-1",
    request: { action: "reject", expectedVersion: created.version, reason: "Please try another direction." },
  });
  assert.equal(rejected.status, 200);
  assert.equal((await rejected.json()).data.proposal.status, "rejected");

  const transitions = await humanApi.request(`http://localhost/proposals/${proposalId}/transitions`);
  assert.equal(transitions.status, 200);
  assert.equal((await transitions.json()).data.length, 1);
});

test("exposes proposal previews without workspace paths and rejects unbound artifact requests", async (t) => {
  const { humanApi } = await fixture(t);
  await createProposal(humanApi);
  const previewResponse = await humanApi.request(`http://localhost/proposals/${proposalId}/preview`);
  assert.equal(previewResponse.status, 200);
  const preview = (await previewResponse.json()).data;
  assert.equal(preview.revision, 0);
  assert.equal(preview.diff, null);
  assert.equal(preview.artifacts, null);
  assert.equal(JSON.stringify(preview).includes("/tmp/"), false);

  const artifact = await humanApi.request(`http://localhost/proposals/${proposalId}/artifacts/pdf?revision=1`);
  assert.equal(artifact.status, 400);
  assert.equal((await artifact.json()).error.code, "validation_error");
});

test("sanitizes workspace failures before returning them to the browser", async (t) => {
  const { humanApi, proposalService, proposalWorkspace } = await fixture(t);
  const created = (await (await createProposal(humanApi)).json()).data.proposal;
  const editing = proposalService.transitionProposal(
    proposalId,
    { action: "start_editing", expectedVersion: created.version },
    { type: "system", id: "test" },
    "sanitize-start",
  ).proposal;
  proposalService.transitionProposal(
    proposalId,
    {
      action: "record_revision",
      expectedVersion: editing.version,
      contentDigest: "d".repeat(64),
      changedFiles: ["books/le-monde-va-vite-pas-nous/manuscript/chapters/04.md"],
    },
    { type: "system", id: "test" },
    "sanitize-revision",
  );
  proposalWorkspace.inspect = async () => {
    throw new ProposalWorkspaceError("controller_unavailable", "failed at /srv/mimibook/workspaces/secret");
  };
  const response = await humanApi.request(`http://localhost/proposals/${proposalId}/preview`);
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(JSON.stringify(payload).includes("/srv/"), false);
  assert.equal(payload.error.code, "controller_unavailable");
});

test("keeps approval off the generic action route and requires an explicit acceptance body", async (t) => {
  const { humanApi } = await fixture(t);
  const created = (await (await createProposal(humanApi)).json()).data.proposal;
  const implicit = await jsonRequest(humanApi, `/proposals/${proposalId}/actions`, "POST", {
    idempotencyKey: "chat-said-yes",
    request: {
      action: "approve",
      expectedVersion: created.version,
      revision: 1,
      contentDigest: "b".repeat(64),
      previewDiffSha256: "c".repeat(64),
      baseCommit: "a".repeat(40),
      pdfSha256: "d".repeat(64),
      sourceMapSha256: "e".repeat(64),
      acceptanceKey: "chat-said-yes",
    },
  });
  assert.equal(implicit.status, 400);
  assert.equal((await implicit.json()).error.code, "validation_error");

  const incompleteAccept = await jsonRequest(humanApi, `/proposals/${proposalId}/accept`, "POST", {
    confirmation: "accept_exact_preview",
    idempotencyKey: "explicit-but-incomplete",
  });
  assert.equal(incompleteAccept.status, 400);
  assert.equal((await incompleteAccept.json()).error.code, "validation_error");
});

test("enforces actor permissions, optimistic versions, strict payloads, and not-found responses", async (t) => {
  const { humanApi, agentApi } = await fixture(t);
  const created = (await (await createProposal(humanApi)).json()).data.proposal;

  const humanStart = await jsonRequest(humanApi, `/proposals/${proposalId}/actions`, "POST", {
    idempotencyKey: "human-start",
    request: { action: "start_editing", expectedVersion: created.version },
  });
  assert.equal(humanStart.status, 400);
  assert.equal((await humanStart.json()).error.code, "validation_error");

  const agentStart = await jsonRequest(agentApi, `/proposals/${proposalId}/actions`, "POST", {
    idempotencyKey: "agent-start",
    request: { action: "start_editing", expectedVersion: created.version },
  });
  assert.equal(agentStart.status, 400);
  assert.equal((await agentStart.json()).error.code, "validation_error");

  const rejected = await jsonRequest(humanApi, `/proposals/${proposalId}/actions`, "POST", {
    idempotencyKey: "reject-before-stale",
    request: { action: "reject", expectedVersion: created.version, reason: "Fixture rejection." },
  });
  assert.equal(rejected.status, 200);

  const stale = await jsonRequest(humanApi, `/proposals/${proposalId}/actions`, "POST", {
    idempotencyKey: "stale",
    request: { action: "regenerate", expectedVersion: created.version },
  });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.code, "transition_conflict");

  const injected = await jsonRequest(humanApi, "/proposals", "POST", {
    idempotencyKey: "unsafe-create",
    title: "Unsafe",
    pageCount: 82,
    workspacePath: "/srv/mimibook/workspaces/unsafe",
  });
  assert.equal(injected.status, 400);
  assert.equal((await injected.json()).error.code, "validation_error");

  const missing = await humanApi.request("http://localhost/proposals/prp_01ARZ3NDEKTSV4RRFFQ69G5FAZ");
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, "not_found");
});
