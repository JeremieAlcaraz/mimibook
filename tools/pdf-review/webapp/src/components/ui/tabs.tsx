/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/components/ui/tabs.tsx, licensed MIT OR Apache-2.0.
 * See ../../../NOTICE.md.
 *
 * Thin styled wrappers over Base UI's headless Tabs — Base UI owns the roving
 * focus, ARIA wiring, and active-panel state; these components only add the
 * Plannotator look. Used by the side panel's Annotation/Chat tabs (T07).
 *
 * One divergence from the source: Plannotator wraps each part in
 * `React.forwardRef`; on React 19 `ref` is a plain prop, so these are plain
 * functions taking `ComponentPropsWithRef`. Same classes, same ref behaviour.
 */
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import type { ComponentPropsWithRef } from "react";

import { cn } from "../../lib/utils";

const Tabs = TabsPrimitive.Root;

function TabsList({ className, ...props }: ComponentPropsWithRef<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn("flex data-[orientation=vertical]:flex-col", className)}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: ComponentPropsWithRef<typeof TabsPrimitive.Tab>) {
  return (
    <TabsPrimitive.Tab
      className={cn(
        "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-[13px] font-medium text-foreground",
        "hover:bg-surface-1",
        "data-active:bg-primary/10 data-active:text-foreground",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        "disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: ComponentPropsWithRef<typeof TabsPrimitive.Panel>) {
  return <TabsPrimitive.Panel className={cn("flex-1 outline-none", className)} {...props} />;
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
