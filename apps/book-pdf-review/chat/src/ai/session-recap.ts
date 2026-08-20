import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, 60) || "session";
}

export interface SessionRecapInput {
  repoRoot: string;
  bookRoot?: string;
  request: string;
  editedPaths: readonly string[];
  rebuildResult: string;
  now?: Date;
}

/**
 * Writes a short recap of a chat-triggered edit + rebuild to
 * book/editorial/chat-sessions/, mirroring the existing annotation-batch
 * "application report" pattern. This is the durable record that lets Pi (or
 * the human) answer "what did we do last time" via git_log/git_diff plus
 * this file, once a browser tab closes or the server restarts — see
 * spec.md's "no server-side session persistence" decision.
 */
export async function writeSessionRecap(input: SessionRecapInput): Promise<string> {
  const now = input.now ?? new Date();
  const dateStamp = now.toISOString().slice(0, 10);
  const dir = input.bookRoot
    ? join(input.bookRoot, "editorial", "chat-sessions")
    : join(input.repoRoot, "book", "editorial", "chat-sessions");
  await mkdir(dir, { recursive: true });
  const fileName = `${dateStamp}-${slugify(input.request)}-${now.getTime()}.md`;
  const filePath = join(dir, fileName);
  const filesList = input.editedPaths.length
    ? input.editedPaths.map((path) => `- \`${path}\``).join("\n")
    : "_Aucun fichier édité._";
  const content = `# Session chat — ${now.toISOString()}

## Demande

${input.request}

## Fichiers touchés

${filesList}

## Résultat du rebuild

${input.rebuildResult}
`;
  await writeFile(filePath, content, "utf8");
  return filePath;
}
