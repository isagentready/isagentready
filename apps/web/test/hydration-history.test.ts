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

/**
 * Sets the URL and the state of the current entry as the browser does at a traversal. The router
 * history wraps `replaceState` of the window, so this function calls the method of the prototype.
 */
const browserEntry = (state: unknown, path: string): void => {
  History.prototype.replaceState.call(window.history, state, "", `${origin}${path}`);
};

/** A Back or Forward of the browser to `path`. */
const traverse = (path: string): void => {
  browserEntry(window.history.state, path);
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
};

/** A Back of the browser to `path`: the entry before the current entry. */
const back = (path: string): void => {
  const index = Number(window.history.state?.__TSR_index ?? 0);
  browserEntry({ __TSR_index: index - 1, __TSR_key: "previous", key: "previous" }, path);
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
};

/** A click on a link to a fragment of the page: a new entry without state, and `popstate`. */
const followFragment = (path: string): void => {
  History.prototype.pushState.call(window.history, null, "", `${origin}${path}`);
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
};

/** The histories of the test. Each one listens to the window until the test ends. */
const started: Array<HydrationHistory> = [];

const startHistory = (): HydrationHistory & { readonly notified: () => ReadonlyArray<string> } => {
  const hydration = hydrationHistory(window);
  started.push(hydration);
  const notified: Array<string> = [];
  hydration.history.subscribe(() => {
    notified.push(hydration.history.location.pathname);
  });
  return { ...hydration, notified: () => notified };
};

afterEach(() => {
  for (let hydration = started.pop(); hydration !== undefined; hydration = started.pop()) {
    hydration.history.destroy();
  }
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

  it("keeps the rendered href after a Back to a fragment of another page during the hydration", async () => {
    // The router loads the route again when the href differs from the href of the hydrated
    // location, also when only the fragment differs.
    loadDocument("/en/");
    const hydration = startHistory();

    back("/en/audits#main-content");

    expect(hydration.history.location.href).toBe("/en/");
    expect(hydration.notified()).toEqual([]);
    await hydration.endHydration();
    expect(hydration.history.location.href).toBe("/en/audits#main-content");
  });

  it("tells the router about a fragment that the visitor followed during the hydration", async () => {
    loadDocument("/en/");
    const hydration = startHistory();

    followFragment("/en/#main-content");

    expect(hydration.history.location.hash).toBe("");
    await hydration.endHydration();
    expect(hydration.history.location.hash).toBe("#main-content");
    expect(hydration.notified()).not.toEqual([]);
  });

  it("tells the router about a fragment that the page removed during the hydration", async () => {
    loadDocument("/en/monitoring#token=abc");
    const hydration = startHistory();

    // The page code calls the `replaceState` of the window, as the monitoring links do.
    window.history.replaceState(null, "", "/en/monitoring");

    await hydration.endHydration();
    expect(hydration.history.location.hash).toBe("");
    expect(hydration.notified()).not.toEqual([]);
  });

  it("asks the blockers about a Back during the hydration once, at its end, with the browser URL", async () => {
    // The history of the router asks the blockers at each `popstate` event. During the hydration,
    // it gave them the rendered location as the next location.
    loadDocument("/en/");
    const hydration = startHistory();
    const go = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    const asked: Array<string> = [];
    hydration.history.block({
      enableBeforeUnload: false,
      blockerFn: ({ nextLocation, action }) => {
        asked.push(`${action} ${nextLocation.pathname}`);
        return true;
      },
    });

    back("/en/audits");
    // The history of the router runs the blockers of a `popstate` event in a later microtask.
    await Promise.resolve();
    await Promise.resolve();
    expect(asked).toEqual([]);
    expect(go).not.toHaveBeenCalled();

    await hydration.endHydration();

    expect(asked).toEqual(["BACK /en/audits"]);
    // An index of the entry gives the distance. Without it, the router called `go(0)`: a reload of
    // the new entry.
    expect(go.mock.calls).toEqual([[1]]);
  });

  it("goes back by one entry when a blocker refuses a Back to a fragment entry during the hydration", async () => {
    // A link to a fragment makes an entry without state. Before the fix, the history gave no index
    // for that entry, and the router called `go(NaN)`: a reload of the refused entry.
    loadDocument("/en/");
    browserEntry({ __TSR_index: 1, __TSR_key: "loaded", key: "loaded" }, "/en/");
    const hydration = startHistory();
    const go = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    hydration.history.block({ enableBeforeUnload: false, blockerFn: () => true });

    browserEntry(null, "/en/audits#main-content");
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    await hydration.endHydration();

    expect(go.mock.calls).toEqual([[1]]);
  });

  it("gives a fragment entry the next index and one key without the Navigation API", async () => {
    // Issue 281. happy-dom has no Navigation API, as an older browser.
    loadDocument("/en/about");
    browserEntry({ __TSR_index: 1, __TSR_key: "loaded", key: "loaded" }, "/en/about");
    const { history, endHydration } = startHistory();
    await endHydration();

    followFragment("/en/about#team");
    const { __TSR_index: index, __TSR_key: key } = history.location.state;

    expect(index).toBe(2);
    expect(window.history.state).toEqual({ __TSR_index: 2, __TSR_key: key, key });
  });

  it("keeps the fields of a page script in the state of an entry without a key", async () => {
    loadDocument("/en/about");
    const { history, endHydration } = startHistory();
    await endHydration();

    window.history.pushState({ panel: "open" }, "", `${origin}/en/about#team`);

    expect(window.history.state).toMatchObject({ panel: "open", __TSR_index: 1 });
    expect(history.location.state.__TSR_key).toBe(window.history.state.__TSR_key);
  });

  it("does not go back when the visitor traverses again while a blocker refuses a Back", async () => {
    // Issue 234: the history went back by the distance of the refused Back from the entry of the
    // later traversal, so the browser showed a third page.
    loadDocument("/en/about");
    const hydration = startHistory();
    const go = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    let answer: (refuse: boolean) => void = () => undefined;
    hydration.history.block({
      enableBeforeUnload: false,
      blockerFn: ({ action }) =>
        action === "BACK" ? new Promise<boolean>((resolve) => (answer = resolve)) : false,
    });
    const loadedState: unknown = window.history.state;
    back("/en/privacy");

    const end = hydration.endHydration();
    await Promise.resolve();
    // A Forward to the loaded entry while the blocker decides.
    browserEntry(loadedState, "/en/about");
    window.dispatchEvent(new PopStateEvent("popstate", { state: loadedState }));
    answer(true);
    await end;

    expect(go).not.toHaveBeenCalled();
  });

  it("reads the beforeunload setting of a blocker at each unload", () => {
    // The caller can change the field after the registration. A copy of the blocker kept the old
    // value.
    loadDocument("/en/about");
    const hydration = startHistory();
    const blocker: { enableBeforeUnload: boolean; blockerFn: () => boolean } = {
      enableBeforeUnload: false,
      blockerFn: () => false,
    };
    hydration.history.block(blocker);
    blocker.enableBeforeUnload = true;

    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);

    expect(unload.defaultPrevented).toBe(true);
  });

  it("tells the router about a change of its own history during the hydration", async () => {
    // The router replaces the entry, for example to write the canonical form of a fragment. The
    // history then shows the change already, but the router waits for its notification.
    loadDocument("/en/#%6dain-content");
    const hydration = startHistory();

    hydration.history.replace("/en/#main-content", hydration.history.location.state);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hydration.notified()).toEqual([]);

    await hydration.endHydration();
    expect(hydration.notified()).not.toEqual([]);
    expect(hydration.history.location.hash).toBe("#main-content");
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

  it("reports a change of the fragment at the end of the hydration", async () => {
    // A new href during the hydration makes the router load the route again.
    loadDocument("/en/about");
    const hydration = startHistory();

    traverse("/en/about#team");

    expect(hydration.history.location.hash).toBe("");
    await hydration.endHydration();
    expect(hydration.history.location.pathname).toBe("/en/about");
    expect(hydration.history.location.hash).toBe("#team");
    expect(hydration.notified().at(-1)).toBe("/en/about");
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
      browserEntry(loadedState, "/en/about");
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
