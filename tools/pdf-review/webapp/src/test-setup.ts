import "@testing-library/jest-dom/vitest";

// Node 25's built-in --experimental-webstorage shadows jsdom's window.localStorage
// with a non-functional stub, and jsdom does not implement matchMedia. Both are
// used by ThemeProvider; polyfill them for the test environment only.
if (typeof window !== "undefined") {
  if (typeof window.localStorage.getItem !== "function") {
    const store = new Map<string, string>();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
        setItem: (key: string, value: string) => {
          store.set(key, String(value));
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
        clear: () => store.clear(),
      },
    });
  }

  // jsdom does not implement IntersectionObserver (used by PdfViewer's
  // visible-page tracking, ported from the legacy viewer's pageObserver).
  // A no-op stub is enough: tests exercise render sequencing, not real
  // intersection geometry, which jsdom can't produce anyway.
  if (typeof window.IntersectionObserver !== "function") {
    class IntersectionObserverStub implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = "";
      readonly thresholds: ReadonlyArray<number> = [];
      constructor(_callback: IntersectionObserverCallback, _options?: IntersectionObserverInit) {}
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
      takeRecords = () => [];
    }
    window.IntersectionObserver = IntersectionObserverStub;
  }

  if (typeof window.matchMedia !== "function") {
    window.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    });
  }
}
