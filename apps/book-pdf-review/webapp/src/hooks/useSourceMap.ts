import { useEffect, useState } from "react";
import type { SourceBlock, SourceFileAnchor } from "../lib/sourceMap";

export interface UseSourceMapResult {
  blocks: SourceBlock[];
  fileAnchors: SourceFileAnchor[];
  status: string;
}

/**
 * Loads `source-map.json`. Points at a bundled fixture for now — same
 * reasoning as T08's fixture PDF: the isolated webapp has no backend until
 * T14, where this should point at the real `public/source-map.json` the
 * launcher already serves.
 */
export function useSourceMap(src = "/test-fixtures/source-map.json"): UseSourceMapResult {
  const [blocks, setBlocks] = useState<SourceBlock[]>([]);
  const [fileAnchors, setFileAnchors] = useState<SourceFileAnchor[]>([]);
  const [status, setStatus] = useState("Loading source map…");

  useEffect(() => {
    let cancelled = false;
    setStatus("Loading source map…");
    fetch(src, { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { blocks: SourceBlock[]; file_anchors?: SourceFileAnchor[] }) => {
        if (cancelled) return;
        setBlocks(data.blocks);
        setFileAnchors(data.file_anchors ?? []);
        setStatus(`${data.blocks.length} source blocks loaded`);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setBlocks([]);
        setFileAnchors([]);
        setStatus(err instanceof Error ? err.message : "Failed to load source map");
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  return { blocks, fileAnchors, status };
}
