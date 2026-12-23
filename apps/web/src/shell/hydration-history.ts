/**
 * The browser history of the router during the hydration.
 *
 * React hydrates the server HTML of one URL: the rendered URL. The root document writes its path
 * and query in the `data-rendered-url` attribute of `<html>`. Until the page has hydrated, the
 * history reports that location, and three things follow it:
 * - The router hydrates the route of the rendered URL, also after a Back or a Forward that
 *   changed the URL of the browser. See https://github.com/isagentready/isagentready/issues/184.
 * - The locale of `@isagentready/i18n` comes from the path of the history, not from the URL of
 *   the browser (issue 193).
 * - The router starts no navigation before the end of the hydration (issue 194). The router
 *   module holds each call of `router.navigate` with `afterHydration`.
 * - The router does not load the route again before the end of the hydration (issue 230). The
 *   history keeps the fragment and the entry key of its first read, and the router gets no
 *   notification of the history. At the end of the hydration, the history tells the router about
 *   each change. Else a loader of the client can give other data than the server, for example a
 *   promise for the sections of the home page, and React hydrates the server HTML with other
 *   elements.
 *
 * At the end of the hydration, the history reports the URL of the browser again:
 * - After a traversal of the visitor, the history drops the held navigations: the visitor acted
 *   last. A traversal is a `popstate` event, or a URL that is not the URL that the browser loaded.
 *   When the traversal changed the path or the query, the navigation blockers get it. When a
 *   blocker refuses it, the history goes back to the entry of the loaded document. Otherwise the
 *   history reads the URL again, and the router renders the page of the new URL. The entry keeps
 *   its key, so the router finds its scroll position (issue 197).
 * - The blockers decide a traversal of the hydration only at its end, with the URL of the browser.
 *   During the hydration, the history of the router allows each traversal: it knows only the
 *   rendered location. Until the blockers decide, the history keeps the rendered location and
 *   drops each navigation of the router: a blocker can wait for one. After each traversal of the
 *   visitor during a question, the blockers get a new question about the entry that the browser
 *   shows. A refusal goes back from that entry to the entry that the blockers allowed last. After
 *   that traversal, the history checks the entry again: a traversal of the visitor can come
 *   before it (issue 234).
 * - Without a traversal, the router starts each held navigation in order, one task after the
 *   other: each push then makes its own history entry. The history does not wait for the load of
 *   a navigation, because a redirect or a refused blocker can keep it open. A traversal during
 *   this release drops the navigations that did not start.
 *
 * A link to a fragment, or a page script, makes an entry without a state. The history of the router
 * gives such an entry the index 0, and a new key at each read. The router then does not find the
 * scroll position of the entry, and a blocker gets a wrong distance. So this history writes a key
 * and the index of its position into the entry at the first read (issue 281).
 *
 * React hydrates the route below the root route after the root: the `Outlet` of the root route
 * puts it in a Suspense boundary. Each page of the router renders the page layout or an error
 * page, and these call `useHydrationEnd`. Their effects run only after React hydrated that
 * boundary. Only `useHydrationEnd` ends the hydration (issue 192).
 */
import { readClientPathFrom } from "@isagentready/i18n";
import {
  createBrowserHistory,
  parseHref,
  type BlockerFnArgs,
  type HistoryLocation,
  type NavigationBlocker,
  type RouterHistory,
} from "@tanstack/history";
import { useEffect } from "react";

type PathAndQuery = { readonly pathname: string; readonly search: string };

/** A navigation of the router that waits for the end of the hydration. */
type HeldNavigation = {
  /** Starts the navigation. */
  readonly start: () => void;
  /** Settles the navigation without a change of the location. */
  readonly drop: () => void;
};

/** The phases that report the rendered location and hold the navigations of the router. */
type Rendering = {
  /**
   * `hydrating` until the end of the hydration. `deciding` after the end of a hydration with a
   * traversal, until the blockers decide the traversal. The `deciding` phase drops each
   * navigation of the router at once.
   */
  readonly kind: "hydrating" | "deciding";
  readonly rendered: PathAndQuery;
  /** The navigations of the router, in the order of the calls. */
  readonly held: Array<HeldNavigation>;
};

/** The state of the history: the rendered location until the end of the hydration. */
type Phase =
  | Rendering
  /** The router starts the held navigations, and a new navigation waits behind them. */
  | { readonly kind: "releasing"; readonly held: Array<HeldNavigation> }
  | { readonly kind: "hydrated" };

/** The router history, and the functions that hold navigations and end the hydration. */
export type HydrationHistory = {
  readonly history: RouterHistory;
  /**
   * Starts the navigation now, or after the end of the hydration. A traversal of the visitor
   * drops a held navigation: its promise then resolves without a change of the location.
   */
  readonly afterHydration: (navigate: () => Promise<void>) => Promise<void>;
  /** Reports the URL of the browser from now on. Only the first call has an effect. */
  readonly endHydration: () => Promise<void>;
  /**
   * True during the hydration of a page that can only start at the top. Its entry is new, so it has
   * no saved scroll position. Its URL has no fragment, and the visitor did not go Back or Forward.
   */
  readonly startsAtTop: () => boolean;
};

/** The path and the query of a location, as the `data-rendered-url` attribute holds them. */
export const renderedUrl = (location: PathAndQuery): string =>
  `${location.pathname}${location.search}`;

/**
 * True when two locations have the same path and the same query. The server can write a query
 * value in another form than the browser, for example `+` for `%20`.
 */
const samePathAndQuery = (left: PathAndQuery, right: PathAndQuery): boolean =>
  left.pathname === right.pathname &&
  new URLSearchParams(left.search).toString() === new URLSearchParams(right.search).toString();

/** True when one of the blockers refuses the navigation. The blockers run in order. */
const refused = async (
  blockers: ReadonlyArray<NavigationBlocker>,
  navigation: BlockerFnArgs,
): Promise<boolean> => {
  const [first, ...rest] = blockers;
  if (first === undefined) {
    return false;
  }
  return (await first.blockerFn(navigation)) || refused(rest, navigation);
};

/**
 * The rendered location of the document. `undefined` when the document has no rendered URL of
 * this origin, for example a static error page: the history then reports the URL of the browser.
 */
const renderedLocation = (win: Window): PathAndQuery | undefined => {
  const value = win.document.documentElement.getAttribute("data-rendered-url");
  if (value === null || !value.startsWith("/") || value.startsWith("//")) {
    return undefined;
  }
  const url = new URL(value, win.location.origin);
  return { pathname: url.pathname, search: url.search };
};

/**
 * The path and the query of the URL that the browser loaded the document from, in the form of
 * the browser. The server can render another form of the same URL, for example `/en/about` for
 * `/en//about`. Without a navigation entry, the rendered URL takes its place.
 */
const loadedLocation = (win: Window, rendered: PathAndQuery): PathAndQuery => {
  const timeline: Partial<Pick<Performance, "getEntriesByType">> = win.performance;
  const entry = timeline.getEntriesByType?.("navigation")[0];
  if (entry === undefined) {
    return rendered;
  }
  const url = new URL(entry.name);
  return { pathname: url.pathname, search: url.search };
};

/** The key of a history entry state. The state of a page script has none. */
const entryKey = (state: unknown): string | undefined => {
  if (typeof state !== "object" || state === null) {
    return undefined;
  }
  const key: unknown = Reflect.get(state, "__TSR_key") ?? Reflect.get(state, "key");
  return typeof key === "string" ? key : undefined;
};

/** The index of a history entry state. The history of the router gives an entry without one `0`. */
const entryIndex = (state: unknown): number => {
  const index: unknown =
    typeof state === "object" && state !== null ? Reflect.get(state, "__TSR_index") : undefined;
  return typeof index === "number" ? index : 0;
};

/** True when the history reports the rendered location and holds the navigations of the router. */
const isRendering = (phase: Phase): phase is Rendering =>
  phase.kind === "hydrating" || phase.kind === "deciding";

/** The result of the blocker questions about the traversals of the hydration. */
type Decision =
  /** The browser shows the loaded entry: the router shows its page already. */
  | { readonly kind: "stay" }
  /** The router shows the location of the browser. */
  | { readonly kind: "show" };

/** An entry that the router shows, or that the blockers allowed. */
type Accepted = {
  readonly location: HistoryLocation;
  readonly page: PathAndQuery;
  readonly index: number;
  /** True for the entry of the loaded document. */
  readonly loaded: boolean;
};

/**
 * The decision about a traversal from the accepted entry over `delta` entries, when the blockers
 * do not get it. `undefined` when the blockers decide.
 * - The visitor came back to the accepted entry.
 * - A change of the fragment only stays on the page: the blockers do not get it.
 * - An entry of another page can have the same index: a fragment link after a Back takes the place
 *   of the accepted entry. The history cannot go back then: `go(0)` reloads. So the blockers do
 *   not get it either.
 */
const decisionWithoutBlockers = (
  accepted: Accepted,
  delta: number,
  samePage: boolean,
): Decision | undefined => {
  if (delta === 0 && samePage) {
    return { kind: accepted.loaded ? "stay" : "show" };
  }
  return samePage || delta === 0 ? { kind: "show" } : undefined;
};

/** True for the action of a Back, a Forward or a `go` of the browser. */
const isTraversal = (action: BlockerFnArgs["action"]): boolean =>
  action === "BACK" || action === "FORWARD" || action === "GO";

/** The action of a traversal over `delta` history entries, as the blockers get it. */
const traversalAction = (delta: number): BlockerFnArgs["action"] =>
  delta === -1 ? "BACK" : delta === 1 ? "FORWARD" : "GO";

/**
 * The longest wait for the `popstate` event of a traversal back, in milliseconds. A traversal
 * past the first or the last entry sends no event.
 */
const returnTimeout = 3000;

/**
 * The time without a `popstate` event after which the traversals stop, in milliseconds. A
 * traversal that the visitor started before a return sends its event within this time.
 */
const settleTime = 100;

/** Waits for the next task of the browser: the history then has written the entry of a push. */
const nextTask = (win: Window): Promise<void> =>
  new Promise((resolve) => {
    win.setTimeout(resolve, 0);
  });

/** The history of the browser router. `useHydrationEnd` ends its hydration. */
let active: HydrationHistory | undefined;

/** A browser history that keeps the rendered location until the end of the hydration. */
export const hydrationHistory = (win: Window): HydrationHistory => {
  const rendered = renderedLocation(win);
  let phase: Phase =
    rendered === undefined ? { kind: "hydrated" } : { kind: "hydrating", rendered, held: [] };
  /** True after a Back or a Forward of the visitor during the hydration. */
  let traversed = false;
  /**
   * The fragment and the entry key of the first read. The router loads the route again when the
   * href or the key of the history location differs from the hydrated location. So both stay the
   * same until the end of the hydration. The other fields of the state, such as the index, follow
   * the browser: the router computes the distance of a traversal from the index.
   */
  let renderedEntry: { readonly hash: string; readonly key: string | undefined } | undefined;
  // The history of the router replaces `replaceState` with a function that tells the router.
  const replaceState = win.history.replaceState.bind(win.history);
  /** Writes a key and an index into the entry that the browser shows, when it has no state. */
  const completeEntry = (index: () => number): void => {
    if (win.history.state !== null) {
      return;
    }
    const key = Math.random().toString(36).slice(2);
    replaceState({ key, __TSR_key: key, __TSR_index: index() }, "");
  };
  /** The position of the entry in the browser. `undefined` without the Navigation API. */
  const position = (): number | undefined => win.navigation?.currentEntry?.index;
  /** An entry gets its key at its first load, and it keeps that key after a reload. */
  const isNewEntry = entryKey(win.history.state) === undefined;
  completeEntry(() => position() ?? 0);
  /**
   * The distance between the index and the position of an entry. It changes when the browser
   * removes the oldest entry of a long history. Only the distance for a blocker is wrong then.
   */
  const offset = entryIndex(win.history.state) - (position() ?? 0);
  /**
   * The index of an entry without a state. When the browser does not give its position, an entry
   * of the same page is a new entry after the last location. Another entry keeps the index 0 of
   * the history of the router.
   */
  const missingIndex = (): number => {
    const current = position();
    if (current !== undefined) {
      return current + offset;
    }
    const { location } = history;
    return samePathAndQuery(location, win.location) ? location.state.__TSR_index + 1 : 0;
  };
  const history = createBrowserHistory({
    window: win,
    parseLocation: () => {
      completeEntry(missingIndex);
      const state: unknown = win.history.state;
      if (isRendering(phase)) {
        renderedEntry ??= { hash: win.location.hash, key: entryKey(state) };
        const { pathname, search } = phase.rendered;
        const { hash, key } = renderedEntry;
        return parseHref(`${pathname}${search}${hash}`, {
          ...(typeof state === "object" ? state : {}),
          __TSR_index: entryIndex(state),
          ...(key === undefined ? {} : { key, __TSR_key: key }),
        });
      }
      const { pathname, search, hash } = win.location;
      return parseHref(`${pathname}${search}${hash}`, win.history.state);
    },
  });
  // The router loads the route again at each notification of the history. At the end of the
  // hydration, `endHydration` or `showEntry` tells the router about each change.
  /**
   * True when the history held back the notification of a push or a replace during the hydration.
   * `endHydration` handles a Back or a Forward: it tells the router only about a new location.
   */
  let missed = false;
  const { subscribe } = history;
  history.subscribe = (subscriber) =>
    subscribe((change) => {
      if (isRendering(phase)) {
        missed ||= change.action.type === "PUSH" || change.action.type === "REPLACE";
        return;
      }
      subscriber(change);
    });
  // The history of the router asks the blockers about each `popstate` event. During the
  // hydration, it knows only the rendered location, so the blockers allow each traversal there.
  // `decideTraversals` asks them at the end of the hydration, with the URL of the browser.
  const { block } = history;
  /** The blocker of the caller for each blocker that the history of the router holds. */
  const callerBlockers = new WeakMap<NavigationBlocker, NavigationBlocker>();
  history.block = (blocker) => {
    const held: NavigationBlocker = {
      // The caller can change the field after the registration. Without the field, the history of
      // the router blocks the unload.
      get enableBeforeUnload() {
        return blocker.enableBeforeUnload ?? true;
      },
      blockerFn: (navigation) =>
        isRendering(phase) && isTraversal(navigation.action)
          ? false
          : blocker.blockerFn(navigation),
    };
    callerBlockers.set(held, blocker);
    return block(held);
  };
  const blockers = (): ReadonlyArray<NavigationBlocker> =>
    history._getBlockers().map((blocker) => callerBlockers.get(blocker) ?? blocker);
  const loaded = rendered === undefined ? undefined : loadedLocation(win, rendered);
  /** The count of `popstate` events: a new value shows a new traversal of the visitor. */
  let traversals = 0;
  win.addEventListener("popstate", () => {
    traversals += 1;
    traversed ||= phase.kind !== "hydrated";
  });
  const loadedIndex = history.location.state.__TSR_index;
  readClientPathFrom(() => history.location.pathname);

  const afterHydration = (navigate: () => Promise<void>): Promise<void> => {
    if (phase.kind === "hydrated") {
      return navigate();
    }
    if (phase.kind === "deciding") {
      return Promise.resolve();
    }
    const { held } = phase;
    return new Promise((resolve, reject) => {
      held.push({ start: () => void navigate().then(resolve, reject), drop: resolve });
    });
  };

  /**
   * Tells the router about a change during the hydration, for example a link to a fragment, a page
   * script that removed the fragment, or a replace of the router itself. The router waits for the
   * notification of its own replace.
   */
  const showEntry = (): void => {
    const shown = history.location;
    if (
      missed ||
      shown.hash !== win.location.hash ||
      shown.state.__TSR_key !== entryKey(win.history.state)
    ) {
      // The history reads the URL only at its own changes. It wraps `replaceState`: this call
      // makes it read the URL and tell the router, and the entry keeps its state with its key.
      win.history.replaceState(win.history.state, "");
    }
  };

  /**
   * Waits until the traversals stop: `first` milliseconds without a `popstate` event, then
   * `settleTime` milliseconds after each event.
   */
  const settle = (first: number): Promise<void> =>
    new Promise((resolve) => {
      const done = (): void => {
        win.removeEventListener("popstate", wait);
        resolve();
      };
      let timer = win.setTimeout(done, first);
      const wait = (): void => {
        win.clearTimeout(timer);
        timer = win.setTimeout(done, settleTime);
      };
      win.addEventListener("popstate", wait);
    });

  /**
   * Goes back over a refused traversal of `delta` entries. A traversal of the visitor can come
   * before or after the return: the history waits until the traversals stop. Returns true when
   * the browser left the entry, so the blockers get a question about the entry that it shows.
   */
  const returnFrom = async (delta: number, asked: number): Promise<boolean> => {
    await settle(settleTime);
    if (traversals !== asked) {
      return true;
    }
    const returned = settle(returnTimeout);
    win.history.go(-delta);
    await returned;
    return traversals !== asked;
  };

  /**
   * Asks the blockers about the entry that the browser shows, until the browser shows an entry
   * that the blockers allowed. A traversal of the visitor during a question gives a new question.
   * After a refusal, the history goes back and checks the entry again.
   */
  const decideTraversals = async (shown: HistoryLocation): Promise<Decision> => {
    let accepted: Accepted = {
      // The blockers get the index of the loaded entry. The history location has the index of
      // the browser entry until the end of the hydration.
      location: parseHref(shown.href, { ...shown.state, __TSR_index: loadedIndex }),
      page: loaded ?? shown,
      index: loadedIndex,
      loaded: true,
    };
    for (;;) {
      const asked = traversals;
      const nextLocation = parseHref(
        `${win.location.pathname}${win.location.search}${win.location.hash}`,
        win.history.state,
      );
      const delta = nextLocation.state.__TSR_index - accepted.index;
      const decided = decisionWithoutBlockers(
        accepted,
        delta,
        samePathAndQuery(accepted.page, win.location),
      );
      if (decided !== undefined) {
        return decided;
      }
      const refuse = await refused(blockers(), {
        currentLocation: accepted.location,
        nextLocation,
        action: traversalAction(delta),
      });
      // The history shows the entry when it stays: after an allowed traversal, or when the
      // return does not traverse because the history has no entry at that distance.
      if (traversals === asked && (!refuse || !(await returnFrom(delta, asked)))) {
        return { kind: "show" };
      }
      // The visitor left the entry during the question, or the history went back. An allowed
      // entry is the start of the next traversal.
      accepted = refuse
        ? accepted
        : {
            location: nextLocation,
            page: nextLocation,
            index: nextLocation.state.__TSR_index,
            loaded: false,
          };
    }
  };

  /**
   * Ends a hydration with a traversal of the visitor. The visitor acted last: the history drops
   * each navigation that it held before the questions, so a blocker can wait for one.
   */
  const followTraversals = async (deciding: Rendering, shown: HistoryLocation): Promise<void> => {
    phase = { ...deciding, held: [] };
    for (const navigation of deciding.held) {
      navigation.drop();
    }
    const decision = await decideTraversals(shown);
    phase = { kind: "hydrated" };
    if (decision.kind === "stay") {
      showEntry();
      return;
    }
    // The history reads the URL only at its own changes. It wraps `replaceState`: this call makes
    // it read the URL and tell the router, and the entry keeps its state with its key.
    win.history.replaceState(win.history.state, "");
  };

  const endHydration = async (): Promise<void> => {
    if (phase.kind !== "hydrating") {
      return;
    }
    const { held } = phase;
    // The location of the page that shows: the rendered location with the entry of the first read.
    const currentLocation = history.location;
    if (traversed || (loaded !== undefined && !samePathAndQuery(loaded, win.location))) {
      await followTraversals({ ...phase, kind: "deciding" }, currentLocation);
      return;
    }
    phase = { kind: "releasing", held };
    showEntry();
    for (let next = held.shift(); next !== undefined; next = held.shift()) {
      if (traversed) {
        next.drop();
        continue;
      }
      next.start();
      await nextTask(win);
    }
    phase = { kind: "hydrated" };
  };
  const startsAtTop = (): boolean =>
    phase.kind === "hydrating" && isNewEntry && !traversed && win.location.hash === "";
  active = { history, afterHydration, endHydration, startsAtTop };
  return active;
};

/**
 * Starts the navigation now, or after the end of the hydration of the browser router. The router
 * module wraps `router.navigate` with it.
 */
export const afterHydration = (navigate: () => Promise<void>): Promise<void> =>
  active === undefined ? navigate() : active.afterHydration(navigate);

/**
 * The router asks this after each render if it must set the scroll position. The answer is no at
 * the hydration of a page that can only start at the top: another position comes from a visitor who
 * scrolled before the hydration. The scroll event tells the router that position, so a later Back
 * returns to it. In each other case the router sets the position again, for example after a reload,
 * because WebKit can lose the position that the script in the server HTML restores.
 */
const setsScrollPosition = (): boolean => {
  if (active === undefined || !active.startsAtTop()) {
    return true;
  }
  document.dispatchEvent(new Event("scroll"));
  return false;
};

/**
 * The options of the router that depend on the hydration, in the browser: the hydration history
 * and the scroll restoration. The server has none.
 */
export const routerHistoryOption = (): {
  readonly history?: RouterHistory;
  readonly scrollRestoration?: () => boolean;
} =>
  typeof window === "undefined"
    ? {}
    : { history: hydrationHistory(window).history, scrollRestoration: setsScrollPosition };

/** Ends the hydration of the browser router after the first commit of the calling component. */
export const useHydrationEnd = (): void => {
  useEffect(() => {
    void active?.endHydration();
  }, []);
};
