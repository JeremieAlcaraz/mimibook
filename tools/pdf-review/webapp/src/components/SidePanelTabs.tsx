/**
 * Annotation/Chat tab navigation shell for the review side panel (epic #87,
 * T07). Structure and navigation only — content lands in T09 (Annotation)
 * and T12 (Chat).
 *
 * Not a Plannotator port: Plannotator switches its right panel between
 * "annotations" and "ai" via two separate top-bar buttons and a plain
 * `rightSidebarTab` state (packages/editor/App.tsx), not an ARIA tablist —
 * there is no equivalent component to adapt. This is PDF Review's own
 * structure, built on the Tabs primitives ported in T04 (Base UI: manual
 * activation, arrow keys move the roving focus, Enter/Space activates).
 *
 * Split into two pieces — `SidePanelTabsList` (goes in `SidePanel`'s `title`
 * slot, which already accepts a `ReactNode`) and `SidePanelTabsPanels` (goes
 * in `SidePanel`'s `children`) — sharing one `Tabs` root that the caller
 * wraps around both. This avoids adding a second header row inside
 * `SidePanel`, which already renders one.
 *
 * `keepMounted` is set on both panels deliberately: Base UI's `Tabs.Panel`
 * unmounts inactive panels by default, which would silently drop in-progress
 * state (a draft annotation, an unsent chat message) every time the reviewer
 * switches tabs. Keeping both mounted (and hiding the inactive one via
 * `hidden`) is what "tab switch without losing state" means here.
 */
import type { ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { SparklesIcon } from "./ui/sparkles-icon";

export type SidePanelTabValue = "annotation" | "chat";

export const SIDE_PANEL_TABS_DEFAULT: SidePanelTabValue = "annotation";

interface SidePanelTabsListProps {
  /** Shown as a pill on the Annotation tab, same styling as the T06 header count. */
  annotationCount?: number;
  /** Chat tab is disabled until Ask AI is available (mirrors Plannotator's canUseAskAI gate). */
  chatDisabled?: boolean;
}

export function SidePanelTabsList({ annotationCount, chatDisabled }: SidePanelTabsListProps) {
  return (
    <TabsList className="gap-1">
      <TabsTrigger value="annotation" className="gap-1.5">
        Annotation
        {typeof annotationCount === "number" && annotationCount > 0 ? (
          <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary/10 px-1 font-mono text-[10px] font-medium tabular-nums text-primary">
            {annotationCount}
          </span>
        ) : null}
      </TabsTrigger>
      <TabsTrigger value="chat" className="gap-1.5" disabled={chatDisabled}>
        <SparklesIcon className="size-3.5" />
        Chat
      </TabsTrigger>
    </TabsList>
  );
}

interface SidePanelTabsPanelsProps {
  annotationContent?: ReactNode;
  chatContent?: ReactNode;
}

export function SidePanelTabsPanels({ annotationContent, chatContent }: SidePanelTabsPanelsProps) {
  return (
    <>
      <TabsContent value="annotation" keepMounted className="min-h-0 flex-1 outline-none">
        {annotationContent}
      </TabsContent>
      <TabsContent value="chat" keepMounted className="min-h-0 flex-1 outline-none">
        {chatContent}
      </TabsContent>
    </>
  );
}

export { Tabs as SidePanelTabsRoot };
