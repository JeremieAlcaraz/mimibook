/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/lib/utils.ts, licensed MIT OR Apache-2.0.
 * See ../../NOTICE.md.
 */
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Merge class names with Tailwind-aware conflict resolution.
 * `clsx` handles conditionals/arrays; `twMerge` dedupes conflicting utilities
 * (so a later `bg-*` wins over an earlier one, etc.).
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
