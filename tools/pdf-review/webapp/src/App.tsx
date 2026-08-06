import { useTheme } from "./theme/ThemeProvider";

/**
 * Scaffold control page for the isolated PDF Review webapp workspace (epic #87).
 *
 * Not the real viewer yet: it exists to prove the toolchain (React/Vite/
 * Tailwind) and the adapted Plannotator theme tokens (T03) work together in
 * isolation from the legacy `tools/pdf-review/public/index.html` viewer.
 * The Plannotator-style chrome and panels are added by later issues
 * (T04-T13).
 */
export default function App() {
  const { mode, setMode, resolvedMode } = useTheme();

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-8 text-foreground">
      <div className="max-w-md space-y-4 text-center">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          PDF Review — webapp scaffold
        </p>
        <h1 className="text-2xl font-semibold">Theme tokens wired up</h1>
        <p className="text-sm text-muted-foreground">
          Colors, radius, and type scale come from the adapted Plannotator
          "plannotator" palette ({resolvedMode} mode). The real chrome, side
          panel, and Annotation/Chat tabs land in later issues of epic #87.
        </p>
        <div className="flex items-center justify-center gap-2 pt-2">
          {(["dark", "light", "system"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-md border border-border px-3 py-1.5 text-sm font-medium transition-colors ${
                mode === m
                  ? "bg-primary text-primary-foreground"
                  : "bg-card text-card-foreground hover:bg-muted"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
          <span className="rounded-md bg-card px-2 py-1.5 text-card-foreground">card</span>
          <span className="rounded-md bg-muted px-2 py-1.5 text-muted-foreground">muted</span>
          <span className="rounded-md bg-accent px-2 py-1.5 text-accent-foreground">accent</span>
        </div>
      </div>
    </main>
  );
}
