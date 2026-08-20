import { BookOpen, FileText } from "lucide-react";

import { LAYOUT_PROFILES, type LayoutProfile } from "../lib/layoutProfile";
import { cn } from "../lib/utils";

export interface LayoutModeSelectorProps {
  value: LayoutProfile;
  onChange: (profile: LayoutProfile) => void;
  workAvailable?: boolean;
}

export function LayoutModeSelector({ value, onChange, workAvailable = true }: LayoutModeSelectorProps) {
  return (
    <div
      className="flex items-center gap-1 rounded-2xl border border-border/70 bg-card/90 p-1.5 shadow-xl backdrop-blur-xl"
      role="group"
      aria-label="Composition du PDF"
    >
      {(["work", "book"] as const).map((profile) => {
        const option = LAYOUT_PROFILES[profile];
        const Icon = profile === "work" ? FileText : BookOpen;
        const disabled = profile === "work" && !workAvailable;
        return (
          <button
            key={profile}
            type="button"
            aria-pressed={value === profile}
            disabled={disabled}
            onClick={() => onChange(profile)}
            title={disabled ? "Le PDF A4 n’est pas disponible pour ce document externe." : option.description}
            className={cn(
              "flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors sm:px-3 sm:text-sm",
              value === profile
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
              disabled && "cursor-not-allowed opacity-45",
            )}
          >
            <Icon className="size-4" />
            <span>{option.shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
