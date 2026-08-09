import { useTheme } from "../theme/ThemeProvider";
import type { PdfReviewChatSettings } from "../lib/chatClient";

export function OptionsDialog({
  open,
  onClose,
  settings,
  onResetChatSettings,
}: {
  open: boolean;
  onClose: () => void;
  settings: PdfReviewChatSettings;
  onResetChatSettings: () => void;
}) {
  const { mode, setMode } = useTheme();
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-review-options-title"
        className="w-full max-w-md rounded-xl border border-border bg-card p-5 text-card-foreground shadow-2xl"
      >
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 id="pdf-review-options-title" className="text-base font-semibold">Options</h2>
            <p className="mt-1 text-xs text-muted-foreground">Review display and Chat defaults for this browser/project.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close options" className="rounded-md px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground">×</button>
        </div>

        <div className="space-y-4 text-sm">
          <label className="flex items-center justify-between gap-4">
            <span>
              <span className="block font-medium">Appearance</span>
              <span className="block text-xs text-muted-foreground">Choose the local review theme.</span>
            </span>
            <select aria-label="Appearance" value={mode} onChange={(event) => setMode(event.target.value as "dark" | "light" | "system")} className="rounded-md bg-muted px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-primary/60">
              <option value="dark">Dark</option>
              <option value="light">Light</option>
              <option value="system">System</option>
            </select>
          </label>

          <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
            <p className="font-medium">Chat selection</p>
            <p className="mt-1 text-xs text-muted-foreground">{settings.provider} · {settings.model || "provider default"} · {settings.reasoning}</p>
            <button type="button" onClick={onResetChatSettings} className="mt-3 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted">Reset Chat defaults</button>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={onClose} className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90">Done</button>
        </div>
      </section>
    </div>
  );
}
