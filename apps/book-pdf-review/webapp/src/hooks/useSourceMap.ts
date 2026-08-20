import { useEffect, useState } from "react";
import type { SourceBlock } from "../lib/sourceMap";

export interface UseSourceMapResult {
  blocks: SourceBlock[];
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
  const [status, setStatus] = useState("Loading source map…");

  useEffect(() => {
    let cancelled = false;
    setStatus("Loading source map…");
    fetch(src, { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { blocks: SourceBlock[] }) => {
        if (cancelled) return;
        setBlocks(data.blocks);
        setStatus(`${data.blocks.length} source blocks loaded`);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setBlocks([]);
        setStatus(err instanceof Error ? err.message : "Failed to load source map");
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  return { blocks, status };
}
