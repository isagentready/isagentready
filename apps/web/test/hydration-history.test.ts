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

  it("does not notify the router of a Back during the hydration", () => {
    // The router loads the route again at each notification. During the hydration, a loader of
    // the client can give other data than the server, for example a promise for the home page
    // sections. React then hydrates the server HTML with other elements: React error 418.
    loadDocument("/en/");
    const hydration = startHistory();

    back("/en/audits");

    expect(hydration.notified()).toEqual([]);
    expect(hydration.history.location.pathname).toBe("/en/");
  });

  it("keeps the entry state of the rendered location after a Back during the hydration", async () => {
    // The router loads the route again when the key of the history state differs from the key of
    // the hydrated location. The loader of the client can then give other data than the server.
    loadDocument("/en/");
    const hydration = startHistory();
    const key = hydration.history.location.state.__TSR_key;

    back("/en/audits");

    expect(hydration.history.location.state.__TSR_key).toBe(key);
    await hydration.endHydration();
    expect(hydration.history.location.pathname).toBe("/en/audits");
    expect(hydration.history.location.state.__TSR_key).toBe("previous");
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

  it("holds a commit of the router until the end of the hydration", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    const done: Array<string> = [];

    const commit = hydration.afterHydration(async () => {
      done.push("contact");
    });
    await Promise.resolve();

    expect(done).toEqual([]);

    await hydration.endHydration();
    await commit;

    expect(done).toEqual(["contact"]);
  });

  it("starts each held navigation one task after the other, without a wait for its load", async () => {
    // A redirect, or a blocker that refuses the push, keeps a navigation open. The navigations
    // behind it must still start.
    loadDocument("/en/about");
    const hydration = startHistory();
    const started: Array<string> = [];
    void hydration.afterHydration(() => {
      started.push("blog");
      return new Promise<void>(() => undefined);
    });
    const privacy = hydration.afterHydration(async () => {
      started.push("privacy");
    });

    await hydration.endHydration();
    await privacy;

    expect(started).toEqual(["blog", "privacy"]);
  });

  it("starts a navigation of a held navigation, for example a redirect, after it", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    const started: Array<string> = [];
    const blog = hydration.afterHydration(async () => {
      started.push("blog?page=1");
      await hydration.afterHydration(async () => {
        started.push("blog");
      });
    });

    await hydration.endHydration();
    await blog;

    expect(started).toEqual(["blog?page=1", "blog"]);
  });

  it("drops the held navigations that did not start after a Back during the release", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    const started: Array<string> = [];
    void hydration.afterHydration(async () => {
      started.push("contact");
      back("/en/about");
    });
    const privacy = hydration.afterHydration(async () => {
      started.push("privacy");
    });

    await hydration.endHydration();
    await privacy;

    expect(started).toEqual(["contact"]);
  });

  it("keeps the held navigations when the server rendered another form of the loaded path", async () => {
    // The Worker renders `/en/about` for `/en//about` without a redirect.
    window.history.replaceState(null, "", `${origin}/en//about`);
    document.documentElement.setAttribute("data-rendered-url", "/en/about");
    vi.spyOn(window.performance, "getEntriesByType").mockImplementation((type) =>
      type === "navigation"
        ? [
            {
              name: `${origin}/en//about`,
              entryType: "navigation",
              startTime: 0,
              duration: 0,
              toJSON: () => ({}),
            },
          ]
        : [],
    );
    const hydration = startHistory();
    const started: Array<string> = [];
    const contact = hydration.afterHydration(async () => {
      started.push("contact");
    });

    await hydration.endHydration();
    await contact;

    expect(hydration.history.location.pathname).toBe("/en/about");
    expect(started).toEqual(["contact"]);
  });

  it("does a commit at once after the end of the hydration", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    await hydration.endHydration();
    const done: Array<string> = [];

    void hydration.afterHydration(async () => {
      done.push("contact");
    });

    expect(done).toEqual(["contact"]);
  });

  it("keeps the held commits when the server wrote the query in another form", async () => {
    window.history.replaceState(null, "", `${origin}/en/about?q=hello%20world`);
    document.documentElement.setAttribute("data-rendered-url", "/en/about?q=hello+world");
    const hydration = startHistory();
    const done: Array<string> = [];
    const commit = hydration.afterHydration(async () => {
      done.push("contact");
    });

    await hydration.endHydration();
    await commit;

    expect(done).toEqual(["contact"]);
    expect(hydration.notified()).toEqual([]);
  });

  it("drops the held commits after a traversal of the visitor", async () => {
    loadDocument("/en/about");
    const hydration = startHistory();
    const done: Array<string> = [];
    const commit = hydration.afterHydration(async () => {
      done.push("contact");
    });
    back("/en/privacy");

    await hydration.endHydration();
    await commit;

    expect(done).toEqual([]);
    expect(hydration.history.location.pathname).toBe("/en/privacy");
  });

  it("drops the held commits after a Back to another fragment of the page", async () => {
    loadDocument("/en/about#team");
    const hydration = startHistory();
    const done: Array<string> = [];
    const commit = hydration.afterHydration(async () => {
      done.push("contact");
    });
    back("/en/about#faq");

    await hydration.endHydration();
    await commit;

    expect(done).toEqual([]);
    expect(hydration.history.location.hash).toBe("#faq");
    expect(hydration.notified().at(-1)).toBe("/en/about");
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
    // The entry keeps its key: the router finds the scroll position of the entry with it.
    expect(hydration.history.location.state.__TSR_key).toBe("previous");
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
