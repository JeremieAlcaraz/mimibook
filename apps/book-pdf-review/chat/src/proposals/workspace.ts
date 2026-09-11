import { createHash } from "node:crypto";
import { createConnection } from "node:net";
import { isAbsolute, join, relative, resolve } from "node:path";
import { lstat, realpath } from "node:fs/promises";

import { z } from "zod";

import { proposalIdSchema, type ProposalId } from "../review/ids.js";

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const gitCommitSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const bookIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120);
export const MAX_PROPOSAL_DIFF_BYTES = 524_288;

const repoRelativePathSchema = z.string()
  .min(1)
  .max(512)
  .regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*\\)(?!.*\0).+$/);

export const proposalWorkspaceRevisionSchema = z.object({
  proposalId: proposalIdSchema,
  baseCommit: gitCommitSchema,
  branch: z.string().regex(/^copilot\/review-[0-9a-hjkmnp-tv-z]{26}$/),
  revision: z.number().int().positive(),
  contentDigest: sha256Schema,
  diffSha256: sha256Schema,
  changedFiles: z.array(repoRelativePathSchema).min(1).max(100),
  diff: z.string().refine(
    (value) => Buffer.byteLength(value, "utf8") <= MAX_PROPOSAL_DIFF_BYTES,
    "Proposal diff exceeds its size limit.",
  ),
}).strict().superRefine((revision, context) => {
  const digest = createHash("sha256").update(revision.diff, "utf8").digest("hex");
  if (digest !== revision.diffSha256) {
    context.addIssue({ code: "custom", path: ["diffSha256"], message: "Proposal diff digest does not match its content." });
  }
  if (/^Binary files .+ differ$/m.test(revision.diff)) {
    context.addIssue({ code: "custom", path: ["diff"], message: "Binary proposal changes are not previewable." });
  }
});

export interface PrepareProposalWorkspaceInput {
  proposalId: ProposalId;
  bookId: string;
  baseCommit: string;
  branch: string;
}

/** Internal-only paths. They are never serialized by the HTTP API. */
export interface ProposalWorkspaceContext {
  proposalId: ProposalId;
  repoRoot: string;
  bookRoot: string;
}

export interface PublishProposalWorkspaceInput {
  proposalId: ProposalId;
  contentDigest: string;
  diffSha256: string;
  idempotencyKey: string;
  title: string;
}

export interface ProposalWorkspacePublication {
  proposalId: ProposalId;
  branch: string;
  commit: string;
  replayed: boolean;
}

export interface ProposalWorkspacePort {
  prepare(input: PrepareProposalWorkspaceInput): Promise<ProposalWorkspaceContext>;
  inspect(proposalId: ProposalId, expectedRevision?: number): Promise<ProposalWorkspaceRevision | null>;
  publish(input: PublishProposalWorkspaceInput): Promise<ProposalWorkspacePublication>;
  discard(proposalId: ProposalId, terminalStatus: "rejected" | "failed" | "published"): Promise<void>;
}

export type ProposalWorkspaceRevision = z.infer<typeof proposalWorkspaceRevisionSchema>;

export class ProposalWorkspaceError extends Error {
  override readonly name = "ProposalWorkspaceError";

  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const controllerEnvelopeSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), data: z.unknown() }).strict(),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string().min(1).max(100), message: z.string().min(1).max(1_000) }).strict(),
  }).strict(),
]);

const prepareResponseSchema = z.object({
  proposal_id: proposalIdSchema,
  branch: z.string().regex(/^copilot\/review-[0-9a-hjkmnp-tv-z]{26}$/),
  base_commit: gitCommitSchema,
  replayed: z.boolean(),
}).strict();

const publishResponseSchema = z.object({
  proposal_id: proposalIdSchema,
  branch: z.string().regex(/^copilot\/review-[0-9a-hjkmnp-tv-z]{26}$/),
  commit: gitCommitSchema,
  replayed: z.boolean(),
}).strict();

const inspectResponseSchema = z.object({
  proposal_id: proposalIdSchema,
  branch: z.string().regex(/^copilot\/review-[0-9a-hjkmnp-tv-z]{26}$/),
  base_commit: gitCommitSchema,
  dirty: z.boolean(),
  changed_files: z.array(repoRelativePathSchema).max(100),
  content_digest: sha256Schema,
  diff_sha256: sha256Schema,
  diff: z.string(),
}).strict();

export interface UnixProposalWorkspaceOptions {
  socketPath: string;
  workspaceRoot: string;
  runtimeMirror: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

function childPath(parent: string, child: string): boolean {
  const candidate = relative(parent, child);
  return candidate !== "" && !candidate.startsWith("..") && !isAbsolute(candidate);
}

export class UnixProposalWorkspace implements ProposalWorkspacePort {
  private readonly socketPath: string;
  private readonly workspaceRoot: string;
  private readonly runtimeMirror: string;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;

  constructor(options: UnixProposalWorkspaceOptions) {
    if (!isAbsolute(options.socketPath) || !isAbsolute(options.workspaceRoot) || !isAbsolute(options.runtimeMirror)) {
      throw new ProposalWorkspaceError("config_invalid", "Workspace controller paths must be absolute.");
    }
    this.socketPath = resolve(options.socketPath);
    this.workspaceRoot = resolve(options.workspaceRoot);
    this.runtimeMirror = resolve(options.runtimeMirror);
    if (this.workspaceRoot === this.runtimeMirror || childPath(this.runtimeMirror, this.workspaceRoot) || childPath(this.workspaceRoot, this.runtimeMirror)) {
      throw new ProposalWorkspaceError("config_invalid", "Proposal workspaces must be outside the runtime mirror.");
    }
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxResponseBytes = options.maxResponseBytes ?? 1_048_576;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 100 || this.timeoutMs > 120_000) {
      throw new ProposalWorkspaceError("config_invalid", "Workspace controller timeout is invalid.");
    }
    if (!Number.isSafeInteger(this.maxResponseBytes) || this.maxResponseBytes < 1_024 || this.maxResponseBytes > 4_194_304) {
      throw new ProposalWorkspaceError("config_invalid", "Workspace controller response limit is invalid.");
    }
  }

  private async request(payload: Record<string, unknown>): Promise<unknown> {
    const encoded = `${JSON.stringify(payload)}\n`;
    return await new Promise((resolvePromise, rejectPromise) => {
      const client = createConnection({ path: this.socketPath });
      let response = Buffer.alloc(0);
      let settled = false;
      const finish = (error?: Error, value?: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.destroy();
        if (error) rejectPromise(error);
        else resolvePromise(value);
      };
      const timer = setTimeout(() => finish(new ProposalWorkspaceError("controller_timeout", "Workspace controller timed out.")), this.timeoutMs);
      timer.unref();
      client.once("connect", () => client.end(encoded));
      client.on("data", (chunk: Buffer) => {
        response = Buffer.concat([response, chunk]);
        if (response.length > this.maxResponseBytes) {
          finish(new ProposalWorkspaceError("response_too_large", "Workspace controller response is too large."));
        }
      });
      client.once("error", () => finish(new ProposalWorkspaceError("controller_unavailable", "Workspace controller is unavailable.")));
      client.once("end", () => {
        if (settled) return;
        try {
          if (!response.length || response.at(-1) !== 0x0a) {
            throw new ProposalWorkspaceError("response_invalid", "Workspace controller response is incomplete.");
          }
          const envelope = controllerEnvelopeSchema.parse(JSON.parse(response.toString("utf8")));
          if (!envelope.ok) {
            throw new ProposalWorkspaceError(envelope.error.code, envelope.error.message);
          }
          finish(undefined, envelope.data);
        } catch (error) {
          finish(error instanceof ProposalWorkspaceError
            ? error
            : new ProposalWorkspaceError("response_invalid", "Workspace controller response is invalid."));
        }
      });
    });
  }

  private async resolveContext(proposalId: ProposalId, bookIdInput: string): Promise<ProposalWorkspaceContext> {
    try {
      const bookId = bookIdSchema.parse(bookIdInput);
      const configuredRoot = await realpath(this.workspaceRoot);
      const repoRoot = await realpath(join(configuredRoot, proposalId));
      const bookRoot = await realpath(join(repoRoot, "books", bookId));
      const gitMarker = await lstat(join(repoRoot, ".git"));
      if (!gitMarker.isFile() || !childPath(configuredRoot, repoRoot) || !childPath(repoRoot, bookRoot)) {
        throw new ProposalWorkspaceError("workspace_invalid", "Proposal workspace layout is invalid.");
      }
      if (repoRoot === this.runtimeMirror || childPath(this.runtimeMirror, repoRoot)) {
        throw new ProposalWorkspaceError("workspace_forbidden", "Runtime mirror cannot be used as a proposal workspace.");
      }
      return { proposalId, repoRoot, bookRoot };
    } catch (error) {
      if (error instanceof ProposalWorkspaceError) throw error;
      throw new ProposalWorkspaceError("workspace_invalid", "Proposal workspace layout is invalid.");
    }
  }

  async prepare(input: PrepareProposalWorkspaceInput): Promise<ProposalWorkspaceContext> {
    const proposalId = proposalIdSchema.parse(input.proposalId);
    const bookId = bookIdSchema.parse(input.bookId);
    const baseCommit = gitCommitSchema.parse(input.baseCommit);
    const expectedBranch = `copilot/review-${proposalId.slice(4).toLowerCase()}`;
    if (input.branch !== expectedBranch) {
      throw new ProposalWorkspaceError("branch_forbidden", "Proposal branch does not match its identifier.");
    }
    const data = prepareResponseSchema.parse(await this.request({
      operation: "prepare",
      proposal_id: proposalId,
      book_id: bookId,
      base_commit: baseCommit,
      branch: expectedBranch,
    }));
    if (data.proposal_id !== proposalId || data.branch !== expectedBranch || data.base_commit !== baseCommit) {
      throw new ProposalWorkspaceError("workspace_mismatch", "Workspace controller returned mismatched proposal evidence.");
    }
    return await this.resolveContext(proposalId, bookId);
  }

  async inspect(proposalIdInput: ProposalId, expectedRevision = 1): Promise<ProposalWorkspaceRevision | null> {
    const proposalId = proposalIdSchema.parse(proposalIdInput);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new ProposalWorkspaceError("revision_invalid", "Expected proposal revision is invalid.");
    }
    const data = inspectResponseSchema.parse(await this.request({ operation: "inspect", proposal_id: proposalId }));
    if (data.proposal_id !== proposalId || !data.dirty) return null;
    const parsed = proposalWorkspaceRevisionSchema.safeParse({
      proposalId,
      baseCommit: data.base_commit,
      branch: data.branch,
      revision: expectedRevision,
      contentDigest: data.content_digest,
      diffSha256: data.diff_sha256,
      changedFiles: data.changed_files,
      diff: data.diff,
    });
    if (!parsed.success) {
      const messages = parsed.error.issues.map((issue) => issue.message);
      if (messages.some((message) => message.includes("size limit"))) {
        throw new ProposalWorkspaceError("diff_too_large", "The proposal diff exceeds its size limit.");
      }
      if (messages.some((message) => message.includes("Binary"))) {
        throw new ProposalWorkspaceError("binary_diff", "Binary proposal changes cannot be previewed.");
      }
      throw new ProposalWorkspaceError("inspect_invalid", "Workspace inspection evidence is invalid.");
    }
    return parsed.data;
  }

  async publish(input: PublishProposalWorkspaceInput): Promise<ProposalWorkspacePublication> {
    const proposalId = proposalIdSchema.parse(input.proposalId);
    const contentDigest = sha256Schema.parse(input.contentDigest);
    const diffSha256 = sha256Schema.parse(input.diffSha256);
    const idempotencyKey = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/).parse(input.idempotencyKey);
    const title = z.string().trim().min(1).max(200).refine((value) => !value.includes("\n")).parse(input.title);
    const expectedBranch = `copilot/review-${proposalId.slice(4).toLowerCase()}`;
    const data = publishResponseSchema.parse(await this.request({
      operation: "publish",
      proposal_id: proposalId,
      content_digest: contentDigest,
      diff_sha256: diffSha256,
      idempotency_key: idempotencyKey,
      title,
    }));
    if (data.proposal_id !== proposalId || data.branch !== expectedBranch) {
      throw new ProposalWorkspaceError("publication_mismatch", "Workspace controller returned mismatched publication evidence.");
    }
    return { proposalId, branch: data.branch, commit: data.commit, replayed: data.replayed };
  }

  async discard(proposalIdInput: ProposalId, terminalStatus: "rejected" | "failed" | "published"): Promise<void> {
    const proposalId = proposalIdSchema.parse(proposalIdInput);
    await this.request({ operation: "discard", proposal_id: proposalId, terminal_status: terminalStatus });
  }
}

/** Deterministic in-memory contract implementation for product tests only. */
export class FakeProposalWorkspace implements ProposalWorkspacePort {
  private readonly prepared = new Map<ProposalId, ProposalWorkspaceContext>();
  private readonly preparation = new Map<ProposalId, PrepareProposalWorkspaceInput>();
  private readonly revisions = new Map<ProposalId, ProposalWorkspaceRevision>();
  private readonly publications = new Map<ProposalId, ProposalWorkspacePublication & { idempotencyKey: string; contentDigest: string; diffSha256: string }>();

  constructor(private readonly root = "/virtual/mimibook-workspaces") {}

  async prepare(input: PrepareProposalWorkspaceInput): Promise<ProposalWorkspaceContext> {
    const proposalId = proposalIdSchema.parse(input.proposalId);
    const baseCommit = gitCommitSchema.parse(input.baseCommit);
    const expectedBranch = `copilot/review-${proposalId.slice(4).toLowerCase()}`;
    if (input.branch !== expectedBranch) {
      throw new ProposalWorkspaceError("branch_forbidden", "Proposal branch does not match its identifier.");
    }
    const context = {
      proposalId,
      repoRoot: join(this.root, proposalId),
      bookRoot: join(this.root, proposalId, "books", bookIdSchema.parse(input.bookId)),
    };
    this.prepared.set(proposalId, context);
    this.preparation.set(proposalId, { ...input, baseCommit, branch: expectedBranch });
    return context;
  }

  async inspect(proposalIdInput: ProposalId): Promise<ProposalWorkspaceRevision | null> {
    const proposalId = proposalIdSchema.parse(proposalIdInput);
    if (!this.prepared.has(proposalId)) return null;
    return this.revisions.get(proposalId) ?? null;
  }

  async publish(input: PublishProposalWorkspaceInput): Promise<ProposalWorkspacePublication> {
    const proposalId = proposalIdSchema.parse(input.proposalId);
    const replay = this.publications.get(proposalId);
    if (replay) {
      if (
        replay.idempotencyKey !== input.idempotencyKey
        || replay.contentDigest !== input.contentDigest
        || replay.diffSha256 !== input.diffSha256
      ) {
        throw new ProposalWorkspaceError("publication_conflict", "The proposal was already published from another revision.");
      }
      return { proposalId, branch: replay.branch, commit: replay.commit, replayed: true };
    }
    const preparation = this.preparation.get(proposalId);
    const revision = this.revisions.get(proposalId);
    if (!preparation || !revision) throw new ProposalWorkspaceError("proposal_clean", "The proposal has no changes to publish.");
    if (revision.contentDigest !== input.contentDigest || revision.diffSha256 !== input.diffSha256) {
      throw new ProposalWorkspaceError("proposal_stale", "The proposal changed after approval.");
    }
    const commit = createHash("sha1").update(JSON.stringify(input)).digest("hex");
    const publication = {
      proposalId,
      branch: preparation.branch,
      commit,
      replayed: false,
      idempotencyKey: input.idempotencyKey,
      contentDigest: input.contentDigest,
      diffSha256: input.diffSha256,
    };
    this.publications.set(proposalId, publication);
    return { proposalId, branch: publication.branch, commit, replayed: false };
  }

  async discard(proposalIdInput: ProposalId): Promise<void> {
    const proposalId = proposalIdSchema.parse(proposalIdInput);
    this.prepared.delete(proposalId);
    this.preparation.delete(proposalId);
    this.revisions.delete(proposalId);
  }

  record(input: Omit<ProposalWorkspaceRevision, "baseCommit" | "branch">): void {
    const preparation = this.preparation.get(input.proposalId);
    if (!preparation) throw new Error(`Proposal workspace ${input.proposalId} is not prepared.`);
    const revision = proposalWorkspaceRevisionSchema.parse({
      ...input,
      baseCommit: preparation.baseCommit,
      branch: preparation.branch,
    });
    this.revisions.set(revision.proposalId, revision);
  }
}
