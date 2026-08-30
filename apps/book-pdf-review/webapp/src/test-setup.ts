import { expect } from "vitest";
import * as matchers from "@testing-library/jest-dom/matchers";

expect.extend(matchers);

// Node 25's built-in --experimental-webstorage shadows jsdom's window.localStorage
// with a non-functional stub, and jsdom does not implement matchMedia. Both are
// used by ThemeProvider; polyfill them for the test environment only.
if (typeof window !== "undefined") {
  if (typeof window.localStorage?.getItem !== "function") {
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

  // jsdom does not implement ResizeObserver (used by PdfViewer's
  // fit-to-width, T-scene) and reports 0 for all real layout geometry
  // anyway; stand in with a fixed, plausible width so tests get a defined
  // measurement instead of `fitWidth` staying null forever.
  if (typeof window.ResizeObserver !== "function") {
    class ResizeObserverStub implements ResizeObserver {
      private readonly callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe = (target: Element) => {
        const contentRect = { width: 800, height: 600 } as DOMRectReadOnly;
        queueMicrotask(() => {
          this.callback(
            [{ target, contentRect } as unknown as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        });
      };
      unobserve = () => undefined;
      disconnect = () => undefined;
    }
    window.ResizeObserver = ResizeObserverStub;
  }

  // jsdom does not implement Element.scrollIntoView (used by AnnotationPanel,
  // T10, to scroll a selected card into view).
  if (typeof window.Element.prototype.scrollIntoView !== "function") {
    window.Element.prototype.scrollIntoView = () => undefined;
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
