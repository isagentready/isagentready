// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { hydrationHistory, type HydrationHistory } from "../src/shell/hydration-history.ts";

const origin = window.location.origin;

/** Loads a document at `path`: the URL of the window and its navigation entry. */
const loadDocument = (path: string, entry: "navigation" | "none" = "navigation"): void => {
  window.history.replaceState(null, "", `${origin}${path}`);
  const navigation: PerformanceEntry = {
    name: `${origin}${path}`,
    entryType: "navigation",
    startTime: 0,
    duration: 0,
    toJSON: () => ({}),
  };
  vi.spyOn(window.performance, "getEntriesByType").mockImplementation((type) =>
    entry === "navigation" && type === "navigation" ? [navigation] : [],
  );
};

/** A Back or Forward of the browser to `path`. */
const traverse = (path: string): void => {
  window.history.replaceState(window.history.state, "", `${origin}${path}`);
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
};

const startHistory = (): HydrationHistory & { readonly notified: () => ReadonlyArray<string> } => {
  const hydration = hydrationHistory(window);
  const notified: Array<string> = [];
  hydration.history.subscribe(() => {
    notified.push(hydration.history.location.pathname);
  });
  return { ...hydration, notified: () => notified };
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("hydrationHistory", () => {
  it("reports the loaded location after a Back during the hydration", () => {
    loadDocument("/en/about");
    const hydration = startHistory();

    traverse("/en/privacy");

    expect(hydration.history.location.pathname).toBe("/en/about");
  });

  it("reports the new location and notifies the router at the end of the hydration", () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    traverse("/en/privacy");

    hydration.endHydration();

    expect(hydration.history.location.pathname).toBe("/en/privacy");
    expect(hydration.notified().at(-1)).toBe("/en/privacy");
  });

  it("does not notify the router when the location did not change", () => {
    loadDocument("/en/about?page=2");
    const hydration = startHistory();
    traverse("/en/privacy");
    traverse("/en/about?page=2");
    const before = hydration.notified().length;

    hydration.endHydration();

    expect(hydration.notified()).toHaveLength(before);
    expect(hydration.history.location.search).toBe("?page=2");
  });

  it("keeps a change of the fragment", () => {
    loadDocument("/en/about");
    const hydration = startHistory();

    traverse("/en/about#team");

    expect(hydration.history.location.pathname).toBe("/en/about");
    expect(hydration.history.location.hash).toBe("#team");
  });

  it("reports the browser URL after the end of the hydration", () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    hydration.endHydration();

    traverse("/en/privacy");

    expect(hydration.history.location.pathname).toBe("/en/privacy");
  });

  it("reports the browser URL when the browser gives no navigation entry", () => {
    loadDocument("/en/about", "none");
    const hydration = startHistory();

    traverse("/en/privacy");

    expect(hydration.history.location.pathname).toBe("/en/privacy");
  });

  it("ends the hydration after the timeout when no page ends it", () => {
    vi.useFakeTimers();
    loadDocument("/en/about");
    const hydration = startHistory();
    traverse("/en/privacy");

    vi.advanceTimersByTime(30_000);

    expect(hydration.history.location.pathname).toBe("/en/privacy");
  });
});
