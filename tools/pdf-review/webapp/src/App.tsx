/**
 * Scaffold control page for the isolated PDF Review webapp workspace (epic #87, T02).
 *
 * This is intentionally not the real viewer yet: it exists to prove the
 * React/Vite/Tailwind toolchain builds, serves, and type-checks in isolation
 * from the legacy `tools/pdf-review/public/index.html` viewer and from the
 * existing `tools/pdf-review/chat/` Hono workspace. The Plannotator-style
 * chrome, theme, and panels are added by later issues (T03-T13).
 */
export default function App() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-950 p-8 text-neutral-100">
      <div className="max-w-md space-y-3 text-center">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          PDF Review — webapp scaffold
        </p>
        <h1 className="text-2xl font-semibold">Workspace bootstrapped</h1>
        <p className="text-sm text-neutral-400">
          React 19 + Vite + Tailwind are wired up. The Plannotator-style chrome,
          theme, and Annotation/Chat panels land in later issues of epic #87.
        </p>
      </div>
    </main>
  );
}
