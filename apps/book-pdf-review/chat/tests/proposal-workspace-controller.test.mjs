import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { ProposalWorkspaceError, UnixProposalWorkspace } from "../dist/server/proposals/index.js";

const proposalId = "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const bookId = "le-monde-va-vite-pas-nous";
const baseCommit = "a".repeat(40);
const branch = "copilot/review-01arz3ndektsv4rrffq69g5fav";

async function fixture(t, responder, options = {}) {
  const root = await mkdtemp(join(tmpdir(), "mimibook-workspace-client-"));
  const socketPath = join(root, "controller.sock");
  const workspaceRoot = join(root, "workspaces");
  const repoRoot = join(workspaceRoot, proposalId);
  await mkdir(join(repoRoot, "books", bookId), { recursive: true });
  await writeFile(join(repoRoot, ".git"), "gitdir: fixture\n");
  const requests = [];
  const server = createServer((connection) => {
    let raw = "";
    connection.on("error", () => {});
    connection.setEncoding("utf8");
    connection.on("data", (chunk) => { raw += chunk; });
    connection.on("end", () => {
      const request = JSON.parse(raw);
      requests.push(request);
      connection.end(`${JSON.stringify(responder(request))}\n`);
    });
  });
  await new Promise((resolve, reject) => server.listen(socketPath, resolve).once("error", reject));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const workspace = new UnixProposalWorkspace({
    socketPath,
    workspaceRoot,
    runtimeMirror: join(root, "runtime-mirror"),
    timeoutMs: 1_000,
    ...options,
  });
  return { workspace, requests, repoRoot, root };
}

const fixtureDiff = "fixture diff";
const fixtureDiffSha256 = createHash("sha256").update(fixtureDiff).digest("hex");

function success(request) {
  if (request.operation === "prepare") {
    return { ok: true, data: { proposal_id: proposalId, branch, base_commit: baseCommit, replayed: false } };
  }
  return {
    ok: true,
    data: {
      proposal_id: proposalId,
      branch,
      base_commit: baseCommit,
      dirty: true,
      changed_files: [`books/${bookId}/manuscript/chapters/04.md`],
      content_digest: "b".repeat(64),
      diff_sha256: fixtureDiffSha256,
      diff: fixtureDiff,
    },
  };
}

test("prepares and inspects only the matching opaque proposal workspace", async (t) => {
  const { workspace, requests, repoRoot } = await fixture(t, success);
  const context = await workspace.prepare({ proposalId, bookId, baseCommit, branch });
  const canonicalRepoRoot = await realpath(repoRoot);
  assert.equal(context.repoRoot, canonicalRepoRoot);
  assert.equal(context.bookRoot, join(canonicalRepoRoot, "books", bookId));
  const revision = await workspace.inspect(proposalId);
  assert.equal(revision.baseCommit, baseCommit);
  assert.equal(revision.branch, branch);
  assert.equal(revision.contentDigest, "b".repeat(64));
  assert.equal(revision.diffSha256, fixtureDiffSha256);
  assert.equal(revision.diff, fixtureDiff);
  assert.deepEqual(requests.map((request) => request.operation), ["prepare", "inspect"]);
  assert.equal(JSON.stringify(requests).includes(repoRoot), false);
});

test("publishes only the exact proposal through the bounded controller protocol", async (t) => {
  const commit = "f".repeat(40);
  const responder = (request) => request.operation === "publish"
    ? { ok: true, data: { proposal_id: proposalId, branch, commit, replayed: false } }
    : success(request);
  const { workspace, requests } = await fixture(t, responder);
  await workspace.prepare({ proposalId, bookId, baseCommit, branch });
  const published = await workspace.publish({
    proposalId,
    contentDigest: "b".repeat(64),
    diffSha256: fixtureDiffSha256,
    idempotencyKey: "publish-fixture",
    title: "review(book): fixture",
  });
  assert.deepEqual(published, { proposalId, branch, commit, replayed: false });
  const request = requests.at(-1);
  assert.deepEqual(request, {
    operation: "publish",
    proposal_id: proposalId,
    content_digest: "b".repeat(64),
    diff_sha256: fixtureDiffSha256,
    idempotency_key: "publish-fixture",
    title: "review(book): fixture",
  });
  assert.equal(JSON.stringify(request).includes("main"), false);

  const forbidden = await fixture(t, (request) => request.operation === "publish"
    ? { ok: true, data: { proposal_id: proposalId, branch: "copilot/review-01arz3ndektsv4rrffq69g5faw", commit, replayed: false } }
    : success(request));
  await assert.rejects(
    () => forbidden.workspace.publish({ proposalId, contentDigest: "b".repeat(64), diffSha256: fixtureDiffSha256, idempotencyKey: "forbidden", title: "fixture" }),
    (error) => error instanceof ProposalWorkspaceError && error.code === "publication_mismatch",
  );
});

test("fails closed on controller errors and mismatched evidence", async (t) => {
  const denied = await fixture(t, () => ({ ok: false, error: { code: "workspace_forbidden", message: "Denied." } }));
  await assert.rejects(
    () => denied.workspace.prepare({ proposalId, bookId, baseCommit, branch }),
    (error) => error instanceof ProposalWorkspaceError && error.code === "workspace_forbidden",
  );

  const mismatched = await fixture(t, (request) => ({
    ok: true,
    data: { proposal_id: proposalId, branch, base_commit: "d".repeat(40), replayed: false },
  }));
  await assert.rejects(
    () => mismatched.workspace.prepare({ proposalId, bookId, baseCommit, branch }),
    (error) => error instanceof ProposalWorkspaceError && error.code === "workspace_mismatch",
  );
});

test("rejects malformed and oversized controller responses without exposing their payload", async (t) => {
  const malformed = await fixture(t, () => ({ unexpected: true }));
  await assert.rejects(
    () => malformed.workspace.prepare({ proposalId, bookId, baseCommit, branch }),
    (error) => error instanceof ProposalWorkspaceError && error.code === "response_invalid",
  );
  const oversized = await fixture(t, (request) => ({
    ok: true,
    data: { proposal_id: proposalId, branch, base_commit: baseCommit, replayed: false, padding: "x".repeat(2_000) },
  }), { maxResponseBytes: 1_024 });
  await assert.rejects(
    () => oversized.workspace.prepare({ proposalId, bookId, baseCommit, branch }),
    (error) => error instanceof ProposalWorkspaceError && error.code === "response_too_large",
  );
});

test("rejects branch spoofing, relative configuration and runtime-mirror overlap", async (t) => {
  const { workspace, root } = await fixture(t, success);
  await assert.rejects(
    () => workspace.prepare({ proposalId, bookId, baseCommit, branch: "main" }),
    (error) => error instanceof ProposalWorkspaceError && error.code === "branch_forbidden",
  );
  assert.throws(
    () => new UnixProposalWorkspace({ socketPath: "relative.sock", workspaceRoot: join(root, "w"), runtimeMirror: join(root, "r") }),
    ProposalWorkspaceError,
  );
  assert.throws(
    () => new UnixProposalWorkspace({ socketPath: join(root, "s"), workspaceRoot: join(root, "runtime", "children"), runtimeMirror: join(root, "runtime") }),
    ProposalWorkspaceError,
  );
});
