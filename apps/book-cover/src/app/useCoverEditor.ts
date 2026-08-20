import { useEffect, useMemo, useState } from "react";

import { moveNormalizedFrame, resizeNormalizedFrame } from "../domain/contentLayout";
import {
  createCoverProject,
  migrateCoverProjectToLatest,
  parseCoverProject,
  serializeCoverProject,
  type LatestCoverProject,
} from "../project/coverProject";
import {
  DEFAULT_ELEMENT_FRAME,
  type CoverElement,
  type CoverRegionId,
  type EmbeddedCoverAsset,
  type NormalizedFrame,
} from "../project/coverElements";
import type { LoadedCoverWorkspace } from "../project/coverRegistry";

export const COVER_EDITOR_STORAGE_KEY = "book-cover:workspace:v2";
const DEMO_SHA = "0".repeat(64);
let fallbackId = 0;

export interface SelectedCoverElement {
  readonly region: CoverRegionId;
  readonly element: CoverElement;
}

export function useCoverEditor(workspace?: Pick<LoadedCoverWorkspace, "project" | "panels">) {
  const [project, setProject] = useState<LatestCoverProject>(() => workspace?.project ?? loadProject());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const storageKey = workspace ? `book-cover:workspace:${workspace.project.projectId}` : COVER_EDITOR_STORAGE_KEY;

  useEffect(() => {
    if (!workspace) return;
    setProject(workspace.project);
    setSelectedId(null);
  }, [workspace]);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, serializeCoverProject(project));
      setPersistenceError(null);
    } catch {
      setPersistenceError("Le projet est trop volumineux pour être sauvegardé localement.");
    }
  }, [project, storageKey]);

  const selected = useMemo<SelectedCoverElement | null>(() => {
    if (!selectedId) return null;
    for (const region of regions()) {
      const element = project.content[region].find((candidate) => candidate.id === selectedId);
      if (element) return { region, element };
    }
    return null;
  }, [project, selectedId]);

  function addText(region: CoverRegionId): void {
    const id = nextId("text");
    const element: CoverElement = {
      id,
      type: "text",
      name: "Texte",
      frame: DEFAULT_ELEMENT_FRAME,
      rotationDegrees: 0,
      opacity: 1,
      text: "Nouveau texte",
      fontFamily: "serif",
      fontSizePoints: region === "spine" ? 10 : 24,
      color: "#24211e",
      align: "center",
    };
    setProject((current) => withRegionElements(current, region, [...current.content[region], element]));
    setSelectedId(id);
  }

  async function addImage(region: CoverRegionId, file: File): Promise<void> {
    const asset = await embeddedAsset(file);
    const id = nextId("image");
    const element: CoverElement = {
      id,
      type: "image",
      name: file.name,
      frame: { x: 0.15, y: 0.15, width: 0.7, height: 0.7 },
      rotationDegrees: 0,
      opacity: 1,
      assetId: asset.id,
      fit: "cover",
      alt: file.name,
    };
    setProject((current) => ({
      ...withRegionElements(current, region, [...current.content[region], element]),
      assets: [...current.assets, asset],
    }));
    setSelectedId(id);
  }

  function updateElement(id: string, update: (element: CoverElement) => CoverElement): void {
    setProject((current) => mapElement(current, id, update));
  }

  function moveElement(id: string, deltaX: number, deltaY: number): void {
    updateElement(id, (element) => ({ ...element, frame: moveNormalizedFrame(element.frame, deltaX, deltaY) }));
  }

  function resizeElement(id: string, width: number, height: number): void {
    updateElement(id, (element) => ({ ...element, frame: resizeNormalizedFrame(element.frame, width, height) }));
  }

  function changeRegion(id: string, target: CoverRegionId): void {
    setProject((current) => {
      let moved: CoverElement | null = null;
      let next = current;
      for (const region of regions()) {
        const retained = next.content[region].filter((element) => {
          if (element.id === id) {
            moved = element;
            return false;
          }
          return true;
        });
        next = withRegionElements(next, region, retained);
      }
      return moved ? withRegionElements(next, target, [...next.content[target], moved]) : current;
    });
  }

  function reorderElement(id: string, direction: -1 | 1): void {
    setProject((current) => {
      for (const region of regions()) {
        const elements = [...current.content[region]];
        const index = elements.findIndex((element) => element.id === id);
        if (index < 0) continue;
        const target = Math.max(0, Math.min(elements.length - 1, index + direction));
        if (target === index) return current;
        [elements[index], elements[target]] = [elements[target]!, elements[index]!];
        return withRegionElements(current, region, elements);
      }
      return current;
    });
  }

  function removeElement(id: string): void {
    setProject((current) => {
      let next = current;
      for (const region of regions()) {
        next = withRegionElements(next, region, next.content[region].filter((element) => element.id !== id));
      }
      const usedAssets = new Set(
        Object.values(next.content).flat().flatMap((element) => element.type === "image" ? [element.assetId] : []),
      );
      return { ...next, assets: next.assets.filter((asset) => usedAssets.has(asset.id)) };
    });
    setSelectedId((current) => current === id ? null : current);
  }

  return {
    project,
    declarativePanels: workspace?.panels ?? null,
    persistenceError,
    selected,
    selectedId,
    setSelectedId,
    addText,
    addImage,
    updateElement,
    moveElement,
    resizeElement,
    changeRegion,
    reorderElement,
    removeElement,
  };
}

function loadProject(): LatestCoverProject {
  const fallback = createCoverProject({
    projectId: "cover-workspace",
    profileId: "lulu-pocketbook-paperback",
    sourcePath: "preview://audited-reference",
    fingerprint: { algorithm: "sha256", sha256: DEMO_SHA, byteSize: 1, pageCount: 204 },
  });
  try {
    const stored = window.localStorage.getItem(COVER_EDITOR_STORAGE_KEY);
    return stored ? migrateCoverProjectToLatest(parseCoverProject(stored)) : fallback;
  } catch {
    return fallback;
  }
}

function withRegionElements(
  project: LatestCoverProject,
  region: CoverRegionId,
  elements: readonly CoverElement[],
): LatestCoverProject {
  return { ...project, content: { ...project.content, [region]: elements } };
}

function mapElement(
  project: LatestCoverProject,
  id: string,
  update: (element: CoverElement) => CoverElement,
): LatestCoverProject {
  let next = project;
  for (const region of regions()) {
    next = withRegionElements(next, region, next.content[region].map((element) => element.id === id ? update(element) : element));
  }
  return next;
}

function regions(): readonly CoverRegionId[] {
  return ["backCover", "spine", "frontCover"];
}

function nextId(prefix: string): string {
  if (typeof crypto.randomUUID === "function") return `${prefix}-${crypto.randomUUID()}`;
  fallbackId += 1;
  return `${prefix}-${Date.now()}-${fallbackId}`;
}

async function embeddedAsset(file: File): Promise<EmbeddedCoverAsset> {
  if (file.type !== "image/png" && file.type !== "image/jpeg" && file.type !== "image/webp") {
    throw new TypeError("Seules les images PNG, JPEG et WebP sont acceptées.");
  }
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const dataUrl = await readDataUrl(file);
  return {
    id: nextId("asset"),
    fileName: file.name,
    mediaType: file.type,
    sha256,
    dataUrl,
  };
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Impossible de lire l’image."));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}
