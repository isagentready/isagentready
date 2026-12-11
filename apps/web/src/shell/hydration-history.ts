/**
 * The browser history of the router during the hydration.
 *
 * The router hydrates the route of the location that its history reports. A Back or Forward
 * before the end of the hydration changes the URL of the browser, but the server HTML stays the
 * HTML of the loaded URL. React then hydrates that HTML with the elements of another page and
 * fails (React error 418). See https://github.com/isagentready/isagentready/issues/184.
 *
 * This history reports the path and the query of the loaded document until the page has
 * hydrated. Then it reports the URL of the browser again. When a traversal changed the path or
 * the query in the meantime, the navigation blockers get the traversal:
 * - When a blocker refuses it, the history goes back to the entry of the loaded document.
 * - Otherwise the history replaces the location, and the router renders the page of the new URL.
 *
 * React hydrates the route below the root route after the root: the `Outlet` of the root route
 * puts it in a Suspense boundary. The page layout and the error pages call `useHydrationEnd`.
 * Their effects run only after React hydrated that boundary. A timer ends the hydration of a page
 * without them.
 */
import {
  createBrowserHistory,
  parseHref,
  type BlockerFnArgs,
  type NavigationBlocker,
  type RouterHistory,
} from "@tanstack/history";
import { useEffect } from "react";

type PathAndQuery = { readonly pathname: string; readonly search: string };

/** The router history, and the function that ends the hydration. */
export type HydrationHistory = {
  readonly history: RouterHistory;
  /** Reports the URL of the browser from now on. Only the first call has an effect. */
  readonly endHydration: () => Promise<void>;
};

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
 * The path and the query of the URL that the browser loaded the document from, after redirects.
 * `undefined` when the browser gives no navigation entry: the history then reports the URL of
 * the browser at all times.
 */
const loadedPathAndQuery = (win: Window): PathAndQuery | undefined => {
  const timeline: Partial<Pick<Performance, "getEntriesByType">> = win.performance;
  const entry = timeline.getEntriesByType?.("navigation")[0];
  if (entry === undefined) {
    return undefined;
  }
  const url = new URL(entry.name);
  return { pathname: url.pathname, search: url.search };
};

/**
 * The longest hydration. A page that does not call `useHydrationEnd` must not keep the loaded
 * location: after this time, the history reports the URL of the browser.
 */
const hydrationTimeout = 30_000;

/** The history of the browser router. `useHydrationEnd` ends its hydration. */
let active: HydrationHistory | undefined;

/** A browser history that keeps the loaded location until the end of the hydration. */
export const hydrationHistory = (win: Window): HydrationHistory => {
  let loaded = loadedPathAndQuery(win);
  const history = createBrowserHistory({
    window: win,
    parseLocation: () => {
      const { pathname, search } = loaded ?? win.location;
      return parseHref(`${pathname}${search}${win.location.hash}`, win.history.state);
    },
  });
  const loadedIndex = history.location.state.__TSR_index;
  const endHydration = async (): Promise<void> => {
    if (loaded === undefined) {
      return;
    }
    const traversed =
      loaded.pathname !== win.location.pathname || loaded.search !== win.location.search;
    loaded = undefined;
    if (!traversed) {
      return;
    }
    // After a traversal, the held location has the state of the current entry.
    const currentLocation = history.location;
    const nextLocation = parseHref(
      `${win.location.pathname}${win.location.search}${win.location.hash}`,
      win.history.state,
    );
    const delta = nextLocation.state.__TSR_index - loadedIndex;
    const action = delta === -1 ? "BACK" : delta === 1 ? "FORWARD" : "GO";
    // Without a known distance, the history cannot go back to the loaded entry: `go(0)` reloads.
    if (
      delta !== 0 &&
      (await refused(history._getBlockers(), { currentLocation, nextLocation, action }))
    ) {
      history.go(-delta, { ignoreBlocker: true });
      return;
    }
    history.replace(nextLocation.href, win.history.state, { ignoreBlocker: true });
  };
  win.setTimeout(() => void endHydration(), hydrationTimeout);
  active = { history, endHydration };
  return active;
};

/** The history option of the router: a hydration history in the browser, none on the server. */
export const routerHistoryOption = (): { readonly history?: RouterHistory } =>
  typeof window === "undefined" ? {} : { history: hydrationHistory(window).history };

/** Ends the hydration of the browser router after the first commit of the calling component. */
export const useHydrationEnd = (): void => {
  useEffect(() => {
    void active?.endHydration();
  }, []);
};
