// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { getLocale } from "@isagentready/i18n";
import { hydrationHistory, type HydrationHistory } from "../src/shell/hydration-history.ts";

const origin = window.location.origin;

/** Loads a document at `path`: the URL of the window and the rendered URL of the server HTML. */
const loadDocument = (path: string, rendered: "rendered" | "none" = "rendered"): void => {
  window.history.replaceState(null, "", `${origin}${path}`);
  if (rendered === "rendered") {
    document.documentElement.setAttribute("data-rendered-url", path.split("#")[0] ?? path);
  } else {
    document.documentElement.removeAttribute("data-rendered-url");
  }
};

/** A Back or Forward of the browser to `path`. */
const traverse = (path: string): void => {
  window.history.replaceState(window.history.state, "", `${origin}${path}`);
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
};

/** A Back of the browser to `path`: the entry before the current entry. */
const back = (path: string): void => {
  const index = Number(window.history.state?.__TSR_index ?? 0);
  window.history.replaceState(
    { __TSR_index: index - 1, __TSR_key: "previous", key: "previous" },
    "",
    `${origin}${path}`,
  );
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

  it("reports the new location and notifies the router at the end of the hydration", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    traverse("/en/privacy");

    await hydration.endHydration();

    expect(hydration.history.location.pathname).toBe("/en/privacy");
    expect(hydration.notified().at(-1)).toBe("/en/privacy");
  });

  it("does not notify the router when the location did not change", async () => {
    loadDocument("/en/about?page=2");
    const hydration = startHistory();
    traverse("/en/privacy");
    traverse("/en/about?page=2");
    const before = hydration.notified().length;

    await hydration.endHydration();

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

  it("reports the browser URL after the end of the hydration", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    await hydration.endHydration();

    traverse("/en/privacy");

    expect(hydration.history.location.pathname).toBe("/en/privacy");
  });

  it("reports the browser URL when the document has no rendered URL", () => {
    loadDocument("/en/about", "none");
    const hydration = startHistory();

    traverse("/en/privacy");

    expect(hydration.history.location.pathname).toBe("/en/privacy");
  });

  it("reports the rendered URL, not the URL of the browser at the start", () => {
    // A Back before the scripts ran: the browser URL changed, the server HTML did not.
    window.history.replaceState(null, "", `${origin}/en/privacy`);
    document.documentElement.setAttribute("data-rendered-url", "/en/about?page=2");
    const hydration = startHistory();

    expect(hydration.history.location.pathname).toBe("/en/about");
    expect(hydration.history.location.search).toBe("?page=2");
  });

  it("takes the locale from the rendered URL during the hydration", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    traverse("/nl/privacy");

    expect(getLocale()).toBe("en");

    await hydration.endHydration();

    expect(getLocale()).toBe("nl");
  });

  it("holds a push of the router until the end of the hydration", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();

    hydration.history.push("/en/contact");

    expect(window.location.pathname).toBe("/en/about");
    expect(hydration.notified()).toEqual([]);

    await hydration.endHydration();

    expect(window.location.pathname).toBe("/en/contact");
    expect(hydration.history.location.pathname).toBe("/en/contact");
    expect(hydration.notified()).toEqual(["/en/contact"]);
  });

  it("keeps a subscriber until the end of the hydration, so the router does not load a push", async () => {
    // The router loads a pushed location itself when the history has no subscriber.
    loadDocument("/en/about");
    const { history, endHydration } = hydrationHistory(window);

    expect(history.subscribers.size).toBe(1);

    await endHydration();

    expect(history.subscribers.size).toBe(0);
  });

  it("does the held pushes and replaces in order", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    const length = window.history.length;

    hydration.history.push("/en/contact");
    hydration.history.replace("/en/privacy");
    await hydration.endHydration();

    expect(window.location.pathname).toBe("/en/privacy");
    expect(window.history.length).toBe(length + 1);
  });

  it("drops the held push after a traversal of the visitor", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    hydration.history.push("/en/contact");
    traverse("/en/privacy");

    await hydration.endHydration();

    expect(window.location.pathname).toBe("/en/privacy");
    expect(hydration.history.location.pathname).toBe("/en/privacy");
  });

  it("returns to the loaded entry when a blocker refuses the Back", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    const loadedState: unknown = window.history.state;
    // The browser goes back to the entry of the loaded document and sends `popstate`.
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {
      window.history.replaceState(loadedState, "", `${origin}/en/about`);
      window.dispatchEvent(new PopStateEvent("popstate", { state: loadedState }));
    });
    const seen: Array<string> = [];
    hydration.history.block({
      enableBeforeUnload: false,
      blockerFn: ({ currentLocation, nextLocation, action }) => {
        seen.push(`${currentLocation.pathname} ${nextLocation.pathname} ${action}`);
        return currentLocation.pathname !== nextLocation.pathname;
      },
    });
    back("/en/privacy");

    await hydration.endHydration();

    expect(seen).toContain("/en/about /en/privacy BACK");
    expect(go.mock.calls).toEqual([[1]]);
    expect(hydration.history.location.pathname).toBe("/en/about");
  });

  it("shows the new location when a blocker allows the Back", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    const go = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    hydration.history.block({ enableBeforeUnload: false, blockerFn: () => false });
    back("/en/privacy");

    await hydration.endHydration();

    expect(go).not.toHaveBeenCalled();
    expect(hydration.history.location.pathname).toBe("/en/privacy");
    expect(hydration.notified().at(-1)).toBe("/en/privacy");
  });

  it("keeps the rendered URL without a call of endHydration", () => {
    vi.useFakeTimers();
    loadDocument("/en/about");
    const hydration = startHistory();
    traverse("/en/privacy");

    vi.advanceTimersByTime(120_000);

    expect(hydration.history.location.pathname).toBe("/en/about");
  });
});
