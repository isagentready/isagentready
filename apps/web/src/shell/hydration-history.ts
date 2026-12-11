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
 * the query in the meantime, it sends a `popstate` event, and the router renders the page of the
 * new URL.
 *
 * React hydrates the route below the root route after the root: the `Outlet` of the root route
 * puts it in a Suspense boundary. The page layout and the error pages call `useHydrationEnd`.
 * Their effects run only after React hydrated that boundary. A timer ends the hydration of a page
 * without them.
 */
import { createBrowserHistory, parseHref, type RouterHistory } from "@tanstack/history";
import { useEffect } from "react";

type PathAndQuery = { readonly pathname: string; readonly search: string };

/** The router history, and the function that ends the hydration. */
export type HydrationHistory = {
  readonly history: RouterHistory;
  /** Reports the URL of the browser from now on. Only the first call has an effect. */
  readonly endHydration: () => void;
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
  const endHydration = (): void => {
    if (loaded === undefined) {
      return;
    }
    const traversed =
      loaded.pathname !== win.location.pathname || loaded.search !== win.location.search;
    loaded = undefined;
    if (traversed) {
      win.dispatchEvent(new PopStateEvent("popstate", { state: win.history.state }));
    }
  };
  win.setTimeout(endHydration, hydrationTimeout);
  active = { history, endHydration };
  return active;
};

/** The history option of the router: a hydration history in the browser, none on the server. */
export const routerHistoryOption = (): { readonly history?: RouterHistory } =>
  typeof window === "undefined" ? {} : { history: hydrationHistory(window).history };

/** Ends the hydration of the browser router after the first commit of the calling component. */
export const useHydrationEnd = (): void => {
  useEffect(() => {
    active?.endHydration();
  }, []);
};
