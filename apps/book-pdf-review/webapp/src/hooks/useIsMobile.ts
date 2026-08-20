/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/hooks/useIsMobile.ts, licensed MIT OR Apache-2.0.
 * See ../../NOTICE.md.
 *
 * Ported verbatim. The side panel needs it because Plannotator branches its
 * panel between an inline column and a fixed overlay in JS, not only in CSS.
 */
import { useEffect, useState } from "react";

export function useIsMobile(breakpoint = 768): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < breakpoint : false,
  );

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mql.addEventListener("change", onChange);
    setIsMobile(mql.matches);
    return () => mql.removeEventListener("change", onChange);
  }, [breakpoint]);

  return isMobile;
}
