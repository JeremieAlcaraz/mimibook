import { existsSync } from "node:fs";
import { basename, relative, resolve } from "node:path";

export function resolveActiveBookRoot(repoRoot, requestedRoot) {
  const repository = resolve(repoRoot);
  const requestedParts = requestedRoot?.split("/") ?? [];
  if (!requestedRoot || requestedRoot.startsWith("/") || requestedParts.includes("..")) {
    throw new Error("book-root must be a relative path inside the repository");
  }
  const bookRoot = resolve(repository, requestedRoot);
  const outside = relative(repository, bookRoot).startsWith("..") || relative(repository, bookRoot).includes(".." + "/");
  if (outside) {
    throw new Error("book-root must be a relative path inside the repository");
  }
  if (!existsSync(resolve(bookRoot, "book.yaml"))) {
    throw new Error(`book-root is not a book project: ${requestedRoot}`);
  }
  const bookId = basename(bookRoot);
  return { bookRoot, bookId, registryPath: resolve(repository, "build", bookId, "book.registry.json") };
}

export default function bookWorkflowExtension(pi) {
  pi.registerCommand("book-context", {
    description: "Show the explicit book-root and registry context used by book tools",
    handler: async (args, ctx) => {
      try {
        const context = resolveActiveBookRoot(process.cwd(), args.trim());
        ctx.ui.notify(`book-root=${context.bookRoot}\nbook-id=${context.bookId}\nregistry=${context.registryPath}`, "info");
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
      }
    },
  });
}
