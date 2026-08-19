import { cp, readFile, readdir, realpath, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import {
  BookProjectError,
  compileBookRegistry,
  parseChapterManifest,
  serializeStableJson,
  validateBookRegistry,
  writeBookRegistry,
} from "../src/index.js";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const repositoryRoot = resolve(packageRoot, "../..");
const fixtures = join(packageRoot, "tests/fixtures/valid");
const snapshotPath = join(packageRoot, "tests/snapshots/five-faces.registry.json");
const cliPath = join(packageRoot, "dist/src/cli.js");

describe("deterministic registry compilation", () => {
  it("produces byte-for-byte identical output without machine-specific paths", async () => {
    const root = join(fixtures, "minimal");
    const first = await compileBookRegistry(root);
    const second = await compileBookRegistry(root);
    const text = new TextDecoder().decode(first.bytes);

    expect(second.bytes).toEqual(first.bytes);
    expect(second.sha256).toBe(first.sha256);
    expect(text.endsWith("\n")).toBe(true);
    expect(text.endsWith("\n\n")).toBe(false);
    expect(text).not.toContain(root);
    expect(text).not.toContain(repositoryRoot);
    expect(first.registry.publication.chapters.map(({ path }) => path)).toEqual(["manuscript/chapter.md"]);
    expect(first.registry.cover.panels.map(({ id }) => id)).toEqual(["front", "spine", "back"]);
  });

  it("matches the reviewed five-face registry snapshot", async () => {
    const compiled = await compileBookRegistry(join(fixtures, "five-faces"));
    const expected = await readFile(snapshotPath);

    expect(Buffer.from(compiled.bytes)).toEqual(expected);
    expect(compiled.registry.cover.panels.map(({ id }) => id)).toEqual([
      "front",
      "spine",
      "back",
      "insideFront",
      "insideBack",
    ]);
    expect(compiled.registry.publication.profiles.map(({ id }) => id)).toEqual(["reader-pocket", "review-a4"]);
    expect(compiled.registry.cover.assets.map(({ id }) => id)).toEqual(["portrait", "texture"]);
    expect(compiled.registry.cover.panels[0]!.markdown?.content).toContain("synthetic front panel");
  });

  it("preserves chapter order while sorting non-semantic source collections", async () => {
    const compiled = await compileBookRegistry(join(fixtures, "five-faces"));

    expect(compiled.registry.publication.chapters.map(({ path, order }) => [path, order])).toEqual([
      ["manuscript/01-opening.md", 0],
      ["manuscript/02-closing.md", 1],
    ]);
    const sourcePaths = compiled.registry.sources.map(({ path }) => path);
    expect([...sourcePaths].sort()).toEqual(sourcePaths);
  });

  it("ignores mtimes but changes exact source and registry fingerprints when Markdown bytes change", async () => {
    const root = await copiedFixture("five-faces");
    const canonical = await compileBookRegistry(join(fixtures, "five-faces"));
    const first = await compileBookRegistry(root);
    expect(first.bytes).toEqual(canonical.bytes);
    const frontPath = join(root, "cover/front.md");
    const original = await readFile(frontPath, "utf8");
    const future = new Date("2040-01-01T00:00:00.000Z");
    await utimes(frontPath, future, future);
    const afterMtime = await compileBookRegistry(root);

    expect(afterMtime.bytes).toEqual(first.bytes);
    await writeFile(frontPath, `${original}\nChanged fixture line.\n`);
    const changed = await compileBookRegistry(root);
    const firstFront = first.registry.sources.find(({ path }) => path === "cover/front.md")!;
    const changedFront = changed.registry.sources.find(({ path }) => path === "cover/front.md")!;

    expect(changed.bytes).not.toEqual(first.bytes);
    expect(changed.registry.sourceFingerprint.sha256).not.toBe(first.registry.sourceFingerprint.sha256);
    expect(changedFront.sha256).not.toBe(firstFront.sha256);
    expect(changed.registry.cover.panels[0]!.markdown?.content).toContain("Changed fixture line");
  });

  it("fingerprints every canonical descriptor, chapter, template, panel and asset", async () => {
    const compiled = await compileBookRegistry(join(fixtures, "five-faces"));
    const sourcePaths = compiled.registry.sources.map(({ path }) => path);

    expect(sourcePaths).toEqual(expect.arrayContaining([
      "book.yaml",
      "publication/publication.yaml",
      "cover/cover.yaml",
      "publication/chapters.txt",
      "publication/reader.typ",
      "manuscript/01-opening.md",
      "manuscript/02-closing.md",
      "cover/front.md",
      "cover/spine.md",
      "cover/back.md",
      "cover/inside-front.md",
      "cover/inside-back.md",
      "cover/assets/portrait.png",
      "cover/assets/texture.jpg",
    ]));
    expect(compiled.registry.sources.every(({ sha256, byteSize }) => (
      /^[a-f0-9]{64}$/.test(sha256) && byteSize > 0
    ))).toBe(true);
  });

  it("publishes a strict registry schema that rejects unknown fields", async () => {
    const compiled = await compileBookRegistry(join(fixtures, "minimal"));
    expect(validateBookRegistry(compiled.registry)).toBe(compiled.registry);
    expect(() => validateBookRegistry({ ...compiled.registry, unexpected: true })).toThrowError(
      expect.objectContaining({ code: "SCHEMA_VALIDATION" }),
    );
  });

  it("serializes object keys stably and rejects cyclic values", () => {
    const left = serializeStableJson({ z: 1, nested: { b: 2, a: 1 }, a: 0 });
    const right = serializeStableJson({ a: 0, nested: { a: 1, b: 2 }, z: 1 });
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);

    expect(left).toEqual(right);
    expect(() => serializeStableJson(cyclic)).toThrow("cyclic");
  });
});

describe("manifest and source failures", () => {
  it("rejects duplicate, escaping, external and empty chapter manifests", () => {
    expect(() => parseChapterManifest(
      "manuscript/a.md\nmanuscript/a.md\n",
      "publication/chapters.txt",
      "manuscript",
    )).toThrowError(expect.objectContaining({ code: "INVALID_MANIFEST" }));
    expect(() => parseChapterManifest(
      "../another-book/chapter.md\n",
      "publication/chapters.txt",
      "manuscript",
    )).toThrowError(expect.objectContaining({ code: "INVALID_MANIFEST" }));
    expect(() => parseChapterManifest(
      "research/note.md\n",
      "publication/chapters.txt",
      "manuscript",
    )).toThrowError(expect.objectContaining({ code: "INVALID_MANIFEST" }));
    expect(() => parseChapterManifest("# comments only\n", "publication/chapters.txt", "manuscript"))
      .toThrowError(expect.objectContaining({ code: "INVALID_MANIFEST" }));
  });

  it("returns a bounded source error and writes nothing when a declared source is missing", async () => {
    const parent = await mkdtemp(join(tmpdir(), "book-registry-missing-"));
    const root = join(parent, "book");
    await cp(join(fixtures, "minimal"), root, { recursive: true });
    await rm(join(root, "manuscript/chapter.md"));
    const outputRoot = join(parent, "build");

    await expectBookError(() => writeBookRegistry(root, outputRoot), "MISSING_SOURCE");
    await expect(stat(outputRoot)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("registry writing and CLI", () => {
  it("writes atomically to build/<book-id>/book.registry.json and leaves no temporary file", async () => {
    const parent = await mkdtemp(join(tmpdir(), "book-registry-write-"));
    const root = join(parent, "book");
    const outputRoot = join(parent, "build");
    await cp(join(fixtures, "minimal"), root, { recursive: true });
    const first = await writeBookRegistry(root, outputRoot);
    const second = await writeBookRegistry(root, outputRoot);

    expect(first.outputPath).toBe(join(await realpath(parent), "build/minimal-book/book.registry.json"));
    expect(await readFile(first.outputPath)).toEqual(Buffer.from(first.bytes));
    expect(second.bytes).toEqual(first.bytes);
    expect((await readdir(dirname(first.outputPath))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("refuses an output root inside the book or not named build", async () => {
    const root = await copiedFixture("minimal");
    await expectBookError(() => writeBookRegistry(root, join(root, "build")), "INVALID_OUTPUT");
    await expectBookError(() => writeBookRegistry(root, join(dirname(root), "artifacts")), "INVALID_OUTPUT");
  });

  it("keeps two book ids isolated under a shared build root", async () => {
    const parent = await mkdtemp(join(tmpdir(), "book-registry-isolation-"));
    const minimal = join(parent, "minimal");
    const fiveFaces = join(parent, "five-faces");
    const outputRoot = join(parent, "build");
    await Promise.all([
      cp(join(fixtures, "minimal"), minimal, { recursive: true }),
      cp(join(fixtures, "five-faces"), fiveFaces, { recursive: true }),
    ]);
    const [first, second] = await Promise.all([
      writeBookRegistry(minimal, outputRoot),
      writeBookRegistry(fiveFaces, outputRoot),
    ]);

    expect(first.outputPath).not.toBe(second.outputPath);
    expect(first.outputPath).toContain("/minimal-book/");
    expect(second.outputPath).toContain("/five-face-book/");
  });

  it("runs validate without writing and compile with concise JSON output", async () => {
    const parent = await mkdtemp(join(tmpdir(), "book-registry-cli-"));
    const root = join(parent, "book");
    const outputRoot = join(parent, "build");
    await cp(join(fixtures, "minimal"), root, { recursive: true });

    const validation = runCli(["validate", "--book-root", root], parent);
    expect(validation.status).toBe(0);
    expect(JSON.parse(validation.stdout).bookId).toBe("minimal-book");
    await expect(stat(outputRoot)).rejects.toMatchObject({ code: "ENOENT" });

    const compilation = runCli([
      "compile", "--book-root", root, "--output-root", outputRoot,
    ], parent);
    expect(compilation.status).toBe(0);
    expect(JSON.parse(compilation.stdout).outputPath).toBe(
      join(await realpath(parent), "build/minimal-book/book.registry.json"),
    );
  });

  it("bounds CLI errors and the repository ignores generated registries", async () => {
    const failed = runCli(["validate", "--book-root", "/definitely/missing/book"], packageRoot);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("[MISSING_SOURCE]");
    expect(failed.stderr.split("\n").length).toBeLessThanOrEqual(7);

    const ignored = spawnSync("git", ["check-ignore", "-q", "build/example/book.registry.json"], {
      cwd: repositoryRoot,
    });
    expect(ignored.status).toBe(0);
  });
});

async function copiedFixture(name: "minimal" | "five-faces"): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), `book-registry-${name}-`));
  const root = join(parent, "book");
  await cp(join(fixtures, name), root, { recursive: true });
  return root;
}

function runCli(args: readonly string[], cwd: string): Readonly<{ status: number | null; stdout: string; stderr: string }> {
  const result = spawnSync(process.execPath, [cliPath, ...args], { cwd, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

async function expectBookError(
  action: () => unknown | Promise<unknown>,
  code: BookProjectError["code"],
): Promise<void> {
  try {
    await action();
    throw new Error(`Expected BookProjectError ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(BookProjectError);
    expect(error).toMatchObject({ code });
  }
}
