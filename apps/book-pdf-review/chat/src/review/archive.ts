import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";

import { z } from "zod";

import {
  assertCompletedReviewSession,
  buildLegacyAnnotationBatch,
  buildReviewSessionSnapshot,
  type ReviewSessionSnapshot,
} from "./export.js";
import type { ReviewActor, ReviewEvent, ReviewSession } from "./schema.js";
import type { ReviewService } from "./service.js";
import type { ReviewStore, StoredReviewAsset } from "./sqlite-store.js";

const slugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100);
const timestampSchema = z.iso.datetime({ offset: true });

export interface ArchiveReviewSessionOptions {
  store: ReviewStore;
  service: ReviewService;
  actor: ReviewActor;
  sessionId: string;
  repoRoot: string;
  archiveRoot?: string;
  slug?: string;
  now?: () => string;
}

export interface ArchiveReviewSessionResult {
  directory: string;
  snapshot: ReviewSessionSnapshot;
  replayed: boolean;
}

export class ReviewArchiveError extends Error {
  override readonly name: string = "ReviewArchiveError";
}

function inside(parent: string, candidate: string): boolean {
  const path = relative(parent, candidate);
  return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path));
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function archiveName(exportedAt: string, sessionId: string, slug?: string): string {
  const day = exportedAt.slice(0, 10);
  return `${day}-${slug === undefined ? sessionId.toLowerCase() : slugSchema.parse(slug)}`;
}

function renderApplicationReport(snapshot: ReviewSessionSnapshot): string {
  const verified = snapshot.annotations.filter(({ annotation }) => annotation.workflow.status === "human_verified").length;
  const dismissed = snapshot.annotations.filter(({ annotation }) => annotation.workflow.status === "dismissed").length;
  const lines = [
    `# Review session — ${snapshot.session.title}`,
    "",
    `- **Session:** \`${snapshot.session.id}\``,
    `- **PDF SHA-256:** \`${snapshot.session.pdf.sha256}\``,
    `- **Source commit:** \`${snapshot.session.source.gitCommit}\``,
    `- **Exported at:** ${snapshot.exportedAt}`,
    `- **Annotations:** ${snapshot.annotations.length}`,
    `- **Human verified:** ${verified}`,
    `- **Dismissed:** ${dismissed}`,
  ];
  for (const entry of snapshot.annotations) {
    const annotation = entry.annotation;
    const candidate = annotation.target.type === "text"
      ? annotation.target.source
      : annotation.target.sourceCandidates[0] ?? null;
    lines.push(
      "",
      `## ${annotation.id} — ${annotation.workflow.status}`,
      "",
      `- **Reliability:** ${annotation.reliability.status}`,
      `- **Comment:** ${annotation.comment}`,
      `- **Target:** ${annotation.target.type}`,
      `- **Messages:** ${entry.messages.length}`,
      `- **Transitions:** ${entry.transitions.length}`,
      `- **Visual assets:** ${entry.visualAssets.length}`,
    );
    if (candidate) lines.push(`- **Source:** \`${candidate.file}:${candidate.lineStart}-${candidate.lineEnd}\``);
    if (annotation.workflow.status === "dismissed") lines.push(`- **Reason:** ${annotation.workflow.reason}`);
    if (annotation.workflow.status === "agent_resolved" || annotation.workflow.status === "human_verified") {
      lines.push(`- **Resolution:** ${annotation.workflow.evidence.summary}`);
    }
  }
  lines.push("", "## Archive contract", "", "SQLite was the operational state. This directory is the durable Git-reviewable record.", "");
  return lines.join("\n");
}

function archiveAnnotations(snapshot: ReviewSessionSnapshot): object {
  return {
    schemaVersion: snapshot.schemaVersion,
    sessionId: snapshot.session.id,
    exportedAt: snapshot.exportedAt,
    annotationCount: snapshot.annotations.length,
    annotations: snapshot.annotations.map((entry) => ({
      ...entry,
      visualAssets: entry.visualAssets.map((asset) => ({
        ...asset,
        archivePath: `assets/${asset.id}.webp`,
      })),
    })),
  };
}

function archiveSessionDocument(snapshot: ReviewSessionSnapshot): object {
  return {
    schemaVersion: snapshot.schemaVersion,
    exportedAt: snapshot.exportedAt,
    session: snapshot.session,
    events: snapshot.events,
  };
}

async function writeAssets(directory: string, assets: StoredReviewAsset[]): Promise<object> {
  const assetsDirectory = resolve(directory, "assets");
  await mkdir(assetsDirectory, { recursive: true });
  const manifest = assets.map(({ metadata, content }) => ({
    ...metadata,
    archivePath: `assets/${metadata.id}.webp`,
  }));
  for (const { metadata, content } of assets) {
    await writeFile(resolve(assetsDirectory, `${metadata.id}.webp`), content, { flag: "wx" });
  }
  await writeFile(resolve(assetsDirectory, "manifest.json"), json({ schemaVersion: 1, assets: manifest }), { flag: "wx" });
  return { schemaVersion: 1, assets: manifest };
}

async function validateWrittenArchive(directory: string, assets: StoredReviewAsset[]): Promise<void> {
  for (const name of ["session.json", "annotations.json", "application-report.md", "assets/manifest.json"]) {
    const info = await stat(resolve(directory, name));
    if (!info.isFile() || info.size === 0) throw new ReviewArchiveError(`Archive file ${name} is missing or empty.`);
  }
  JSON.parse(await readFile(resolve(directory, "session.json"), "utf8"));
  JSON.parse(await readFile(resolve(directory, "annotations.json"), "utf8"));
  const manifest = JSON.parse(await readFile(resolve(directory, "assets", "manifest.json"), "utf8")) as { assets?: unknown[] };
  if (!Array.isArray(manifest.assets) || manifest.assets.length !== assets.length) {
    throw new ReviewArchiveError("Archive asset manifest does not match stored visual evidence.");
  }
  for (const { metadata, content } of assets) {
    const archived = await readFile(resolve(directory, "assets", `${metadata.id}.webp`));
    if (!archived.equals(content)) throw new ReviewArchiveError(`Archive asset ${metadata.id} changed during writing.`);
  }
}

async function rewriteSessionDocument(directory: string, snapshot: ReviewSessionSnapshot): Promise<void> {
  const path = resolve(directory, "session.json");
  const temporary = resolve(directory, `.session-${randomUUID()}.tmp`);
  await writeFile(temporary, json(archiveSessionDocument(snapshot)), { flag: "wx" });
  await rename(temporary, path);
}

function projectedArchivedSnapshot(snapshot: ReviewSessionSnapshot, archivedAt: string): ReviewSessionSnapshot {
  const session: ReviewSession = {
    ...snapshot.session,
    status: "archived",
    updatedAt: archivedAt,
    closedAt: snapshot.session.closedAt ?? archivedAt,
  };
  return { ...snapshot, session };
}

async function existingArchiveSessionId(directory: string): Promise<string | null> {
  try {
    const document = JSON.parse(await readFile(resolve(directory, "session.json"), "utf8")) as {
      session?: { id?: unknown };
    };
    return typeof document.session?.id === "string" ? document.session.id : null;
  } catch {
    return null;
  }
}

export async function archiveReviewSession(options: ArchiveReviewSessionOptions): Promise<ArchiveReviewSessionResult> {
  const exportedAt = timestampSchema.parse((options.now ?? (() => new Date().toISOString()))());
  const initial = buildReviewSessionSnapshot(options.store, options.sessionId, exportedAt);
  assertCompletedReviewSession(initial);
  const archiveRoot = resolve(options.archiveRoot ?? resolve(options.repoRoot, "book", "editorial", "review-sessions"));
  const archiveDate = initial.session.closedAt ?? exportedAt;
  const directory = resolve(archiveRoot, archiveName(archiveDate, initial.session.id, options.slug));
  if (!inside(archiveRoot, directory)) throw new ReviewArchiveError("Review archive path escapes its configured root.");
  try {
    await mkdir(archiveRoot, { recursive: true });
  } catch (error) {
    throw new ReviewArchiveError("The configured review archive root is not writable.", { cause: error });
  }

  const existingSessionId = await existingArchiveSessionId(directory);
  if (existingSessionId !== null) {
    if (existingSessionId !== initial.session.id) throw new ReviewArchiveError("Review archive destination belongs to another session.");
    options.service.archiveSession(initial.session.id, options.actor, exportedAt);
    const refreshed = buildReviewSessionSnapshot(options.store, initial.session.id, exportedAt);
    await rewriteSessionDocument(directory, refreshed);
    return { directory, snapshot: refreshed, replayed: true };
  }
  if (initial.session.status === "archived") {
    throw new ReviewArchiveError("This review session is already archived under another destination.");
  }

  const temporary = resolve(archiveRoot, `.tmp-${basename(directory)}-${randomUUID()}`);
  const assets = options.store.listVisualAssets(initial.session.id);
  const projected = projectedArchivedSnapshot(initial, exportedAt);
  try {
    await mkdir(temporary, { recursive: false });
    await writeFile(resolve(temporary, "session.json"), json(archiveSessionDocument(projected)), { flag: "wx" });
    await writeFile(resolve(temporary, "annotations.json"), json(archiveAnnotations(projected)), { flag: "wx" });
    await writeFile(resolve(temporary, "application-report.md"), renderApplicationReport(projected), { flag: "wx" });
    await writeAssets(temporary, assets);
    await validateWrittenArchive(temporary, assets);
    await rename(temporary, directory);
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error instanceof ReviewArchiveError
      ? error
      : new ReviewArchiveError("Failed to write the durable review archive.", { cause: error });
  }

  options.service.archiveSession(initial.session.id, options.actor, exportedAt);
  const finalSnapshot = buildReviewSessionSnapshot(options.store, initial.session.id, exportedAt);
  await rewriteSessionDocument(directory, finalSnapshot);
  return { directory, snapshot: finalSnapshot, replayed: false };
}

export async function exportLegacyReviewHandoff(options: {
  store: ReviewStore;
  sessionId: string;
  repoRoot: string;
  bookRoot?: string;
  outputPath: string;
  pendingRoot?: string;
  now?: () => string;
}): Promise<string> {
  const exportedAt = timestampSchema.parse((options.now ?? (() => new Date().toISOString()))());
  const bookRoot = resolve(options.bookRoot ?? resolve(options.repoRoot, "book"));
  const pendingRoot = resolve(options.pendingRoot ?? resolve(bookRoot, "editorial", "annotation-batches", "pending"));
  const outputPath = resolve(options.outputPath);
  if (!inside(pendingRoot, outputPath) || !outputPath.endsWith(".json")) {
    throw new ReviewArchiveError("Legacy handoff output must be a JSON file inside annotation-batches/pending.");
  }
  const snapshot = buildReviewSessionSnapshot(options.store, options.sessionId, exportedAt);
  const batch = await buildLegacyAnnotationBatch({
    snapshot,
    assets: options.store.listVisualAssets(snapshot.session.id),
    repoRoot: options.repoRoot,
    bookRoot,
    workflowStatuses: ["ready"],
  });
  await mkdir(dirname(outputPath), { recursive: true });
  const temporary = `${outputPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, json(batch), { flag: "wx" });
    try {
      await stat(outputPath);
      throw new ReviewArchiveError("Legacy handoff output already exists.");
    } catch (error) {
      if (error instanceof ReviewArchiveError) throw error;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new ReviewArchiveError("Legacy handoff destination cannot be inspected.", { cause: error });
      }
    }
    await rename(temporary, outputPath);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return outputPath;
}
