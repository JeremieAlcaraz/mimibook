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
        output: "releases/v1/interior.pdf",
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

  it("materializes semantic back-cover blocks and its bleed background from the registry", async () => {
    const cover = registry({
      assets: [{ id: "back-background", path: "cover/background.png", mediaType: "image/png", algorithm: "sha256", sha256: "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81", byteSize: 3 }],
      panels: [{
        id: "back",
        assets: ["back-background"],
        composition: {
          path: "cover/back.yaml",
          algorithm: "sha256",
          sha256: "f".repeat(64),
          byteSize: 100,
          content: {
            schemaVersion: 1,
            coordinateSpace: { reference: "trimBox", origin: "top-left", units: "normalized" },
            background: { id: "back-background", type: "image", role: "background", assetId: "back-background", reference: "bleedBox", focalPoint: { x: 0.5, y: 0.5 }, fit: "cover", alt: "Fond", opacity: 1 },
            blocks: [
              {
                id: "hook",
                type: "text",
                name: "Accroche",
                role: "hook",
                frame: { x: 0.2, y: 0.1, width: 0.6, height: 0.1 },
                typography: { fontFamily: "lora", fontWeight: 400, fontStyle: "italic", sizePoints: 10, lineHeight: 1.2, letterSpacingPoints: 0, color: "#263d5a", align: "center" },
                text: "Accroche",
              },
              { id: "barcode", type: "reservedArea", name: "Code-barres", role: "printer-barcode", preset: "isbn-barcode", placement: "bottom-back" },
            ],
          },
        },
      }],
    });
    const loaded = await loadCoverWorkspace(cover, {
      readBytes: async () => new Uint8Array([1, 2, 3]),
    }, interior);
    expect(loaded.project.content.backCover.map(({ id, type }) => [id, type])).toEqual([
      ["back-background", "image"],
      ["hook", "text"],
      ["barcode", "reservedArea"],
    ]);
    expect(loaded.project.content.backCover[0]).toMatchObject({ role: "background", bleed: true, focalPoint: { x: 0.5, y: 0.5 } });
    expect(loaded.project.content.backCover[1]).toMatchObject({ role: "hook", fontFamily: "lora", fontStyle: "italic" });
    const barcode = loaded.project.content.backCover[2]!;
    expect(barcode.frame.width * 4.25).toBeCloseTo(3.622, 10);
    expect(barcode.frame.height * 6.87).toBeCloseTo(1.26, 10);
    expect((1 - barcode.frame.y - barcode.frame.height) * 6.87 + 0.125).toBeCloseTo(0.5, 10);
    expect((1 - barcode.frame.x - barcode.frame.width) * 4.25).toBeCloseTo(0.5, 10);
  });

  it("rejects an asset whose bytes differ from the registry fingerprint", async () => {
    const cover = registry({
      assets: [{ id: "cover-art", path: "cover/art.png", mediaType: "image/png", algorithm: "sha256", sha256: "0".repeat(64), byteSize: 3 }],
    });
    await expect(loadCoverWorkspace(cover, { readBytes: async () => new Uint8Array([1, 2, 3]) }, interior)).rejects.toThrow("does not match");
  });
});
