/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/components/ThemeProvider.tsx, licensed MIT OR Apache-2.0.
 * See ../../NOTICE.md.
 *
 * Trimmed to a single "catppuccin" palette with dark/light/system mode —
 * PDF Review does not need Plannotator's full multi-palette theme picker
 * (see epic #87 spec, "Non-objectifs"). Catppuccin was picked because it's
 * the palette the reviewer actually runs Plannotator with, not the "plannotator"
 * default palette that was ported and used through T06. The mode-resolution,
 * class-sync, and flash-of-unstyled-content prevention logic is preserved as-is.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type Mode = "dark" | "light" | "system";

type ThemeProviderState = {
  mode: Mode;
  setMode: (mode: Mode) => void;
  resolvedMode: "dark" | "light";
};

const STORAGE_KEY = "pdf-review-theme-mode";
const THEME_ID = "catppuccin";

const ThemeProviderContext = createContext<ThemeProviderState>({
  mode: "dark",
  setMode: () => undefined,
  resolvedMode: "dark",
});

function readStoredMode(defaultMode: Mode): Mode {
  if (typeof window === "undefined") return defaultMode;
  const stored = window.localStorage.getItem(STORAGE_KEY);
  return stored === "dark" || stored === "light" || stored === "system" ? stored : defaultMode;
}

function getSystemIsLight(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: light)").matches;
}

function applyThemeClasses(resolvedMode: "dark" | "light"): void {
  const el = document.documentElement;
  const themeClass = `theme-${THEME_ID}`;
  const wantLight = resolvedMode === "light";
  if (el.classList.contains(themeClass) && el.classList.contains("light") === wantLight) return;
  el.classList.add(themeClass);
  el.classList.toggle("light", wantLight);
}

interface ThemeProviderProps {
  children: ReactNode;
  defaultMode?: Mode;
}

export function ThemeProvider({ children, defaultMode = "dark" }: ThemeProviderProps) {
  const [mode, setModeState] = useState<Mode>(() => readStoredMode(defaultMode));
  const [systemIsLight, setSystemIsLight] = useState(getSystemIsLight);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const preferredMode: "dark" | "light" = mode === "system" ? (systemIsLight ? "light" : "dark") : mode;
  const resolvedMode = preferredMode;

  if (typeof window !== "undefined") {
    applyThemeClasses(resolvedMode);
  }

  useEffect(() => {
    applyThemeClasses(resolvedMode);
  }, [resolvedMode]);

  // Enable color transitions after mount settles — prevents the global `*`
  // transition rule (theme.css) from firing during initial load.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      document.documentElement.classList.add("transitions-ready");
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (mode !== "system") return;
    setSystemIsLight(getSystemIsLight());
    const mediaQuery = window.matchMedia("(prefers-color-scheme: light)");
    const handleChange = () => setSystemIsLight(mediaQuery.matches);
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [mode]);

  const setMode = useCallback((newMode: Mode) => {
    modeRef.current = newMode;
    if (typeof window !== "undefined") window.localStorage.setItem(STORAGE_KEY, newMode);
    setModeState(newMode);
  }, []);

  const value = useMemo<ThemeProviderState>(
    () => ({ mode, setMode, resolvedMode }),
    [mode, setMode, resolvedMode],
  );

  return <ThemeProviderContext.Provider value={value}>{children}</ThemeProviderContext.Provider>;
}

export function useTheme(): ThemeProviderState {
  const context = useContext(ThemeProviderContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
