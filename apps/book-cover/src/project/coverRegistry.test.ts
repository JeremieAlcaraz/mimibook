import { describe, expect, it } from "vitest";

import type { InteriorPdfFingerprint } from "../io/inspectInteriorPdf";
import {
  loadCoverWorkspace,
  loadDeclarativeCoverPanels,
  type DeclarativeCoverRegistry,
} from "./coverRegistry";

const interior: InteriorPdfFingerprint = {
  algorithm: "sha256",
  sha256: "a".repeat(64),
  byteSize: 1234,
  pageCount: 204,
};

function registry(overrides: Partial<DeclarativeCoverRegistry["cover"]> = {}): DeclarativeCoverRegistry {
  return {
    schemaVersion: 1,
    book: { id: "test-book", title: "Test book" },
    publication: {
      defaultProfile: "reader-pocket",
      profiles: [{
        id: "reader-pocket",
        format: "pocket",
        output: { path: "releases/v1/interior.pdf", algorithm: "sha256", sha256: "b".repeat(64), byteSize: 1234 },
      }],
    },
    cover: {
      profile: "lulu-pocketbook-paperback",
      assets: [],
      panels: [
        { id: "front", assets: [], markdown: { path: "cover/front.md", content: "Front v1", algorithm: "sha256", sha256: "c".repeat(64), byteSize: 8 } },
        { id: "spine", assets: [] },
        { id: "back", assets: [], markdown: { path: "cover/back.md", content: "Back", algorithm: "sha256", sha256: "d".repeat(64), byteSize: 4 } },
      ],
      ...overrides,
    },
  };
}

describe("declarative cover registry", () => {
  it("loads the current three panels and leaves interior panels optional", () => {
    const panels = loadDeclarativeCoverPanels(registry());
    expect(Object.keys(panels)).toEqual(["front", "spine", "back"]);
    expect(panels.front.markdown).toMatchObject({ path: "cover/front.md", content: "Front v1" });
    expect(panels.spine.markdown).toBeUndefined();
    expect(panels.insideFront).toBeUndefined();
    expect(panels.insideBack).toBeUndefined();
  });

  it("supports five faces without making inside panels mandatory", () => {
    const panels = loadDeclarativeCoverPanels(registry({
      panels: [
        { id: "front", assets: [] },
        { id: "spine", assets: [] },
        { id: "back", assets: [] },
        { id: "insideFront", assets: [], markdown: { path: "cover/inside-front.md", content: "Inside front", algorithm: "sha256", sha256: "e".repeat(64), byteSize: 12 } },
        { id: "insideBack", assets: [] },
      ],
    }));
    expect(Object.keys(panels)).toEqual(["front", "spine", "back", "insideFront", "insideBack"]);
    expect(panels.insideFront.markdown?.content).toBe("Inside front");
  });

  it("reflects a changed Markdown payload after recompilation", () => {
    const first = loadDeclarativeCoverPanels(registry());
    const second = loadDeclarativeCoverPanels(registry({
      panels: [{ id: "front", assets: [], markdown: { path: "cover/front.md", content: "Front v2", algorithm: "sha256", sha256: "f".repeat(64), byteSize: 8 } }],
    }));
    expect(first.front.markdown?.content).toBe("Front v1");
    expect(second.front.markdown?.content).toBe("Front v2");
  });

  it("loads registry assets and keeps editor state separate from declarative panels", async () => {
    const cover = registry({
      assets: [{ id: "cover-art", path: "cover/art.png", mediaType: "image/png", algorithm: "sha256", sha256: "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81", byteSize: 3 }],
      panels: [{ id: "front", assets: ["cover-art"], markdown: { path: "cover/front.md", content: "Declarative title", algorithm: "sha256", sha256: "c".repeat(64), byteSize: 18 } }],
      editorState: { path: "cover/editor-state.json", algorithm: "sha256", sha256: "1".repeat(64), byteSize: 10 },
    });
    const editorState = JSON.stringify({
      schemaVersion: 2,
      projectId: "test-book-cover",
      profile: { id: "lulu-pocketbook-paperback", ruleVersion: "lulu-personalized-template-2026-08" },
      interior: { sourcePath: "releases/v1/interior.pdf", fingerprint: interior },
      assets: [],
      content: { frontCover: [], spine: [], backCover: [] },
    });
    const loaded = await loadCoverWorkspace(cover, {
      readBytes: async () => new Uint8Array([1, 2, 3]),
      readText: async () => editorState,
    }, interior);
    expect(loaded.assets[0]?.dataUrl).toBe("data:image/png;base64,AQID");
    expect(loaded.panels.front.markdown?.content).toBe("Declarative title");
    expect(loaded.editorState?.projectId).toBe("test-book-cover");
    expect(loaded.project.content).toEqual({ frontCover: [], spine: [], backCover: [] });
  });

  it("rejects an asset whose bytes differ from the registry fingerprint", async () => {
    const cover = registry({
      assets: [{ id: "cover-art", path: "cover/art.png", mediaType: "image/png", algorithm: "sha256", sha256: "0".repeat(64), byteSize: 3 }],
    });
    await expect(loadCoverWorkspace(cover, { readBytes: async () => new Uint8Array([1, 2, 3]) }, interior)).rejects.toThrow("does not match");
  });
});
