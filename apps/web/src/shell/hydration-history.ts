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
 * - A push or a replace waits for the end of the hydration, and the router does not load it
 *   before that (issue 194).
 *
 * At the end of the hydration, the history reports the URL of the browser again:
 * - When a traversal changed the path or the query, the navigation blockers get the traversal.
 *   When a blocker refuses it, the history goes back to the entry of the loaded document.
 *   Otherwise the history replaces the location, and the router renders the page of the new URL.
 *   The traversal of the visitor wins over a waiting push or replace: the history drops them.
 * - Without a traversal, the history does each waiting push and replace in order.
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
  type NavigationBlocker,
  type RouterHistory,
} from "@tanstack/history";
import { useEffect } from "react";

type PathAndQuery = { readonly pathname: string; readonly search: string };

/** The state of the history: the rendered location until the end of the hydration. */
type Phase =
  | {
      readonly kind: "hydrating";
      readonly rendered: PathAndQuery;
      /** The pushes and replaces of the router, in the order of the calls. */
      readonly waiting: Array<() => void>;
    }
  | { readonly kind: "hydrated" };

/** The router history, and the function that ends the hydration. */
export type HydrationHistory = {
  readonly history: RouterHistory;
  /** Reports the URL of the browser from now on. Only the first call has an effect. */
  readonly endHydration: () => Promise<void>;
};

/** The path and the query of a location, as the `data-rendered-url` attribute holds them. */
export const renderedUrl = (location: PathAndQuery): string =>
  `${location.pathname}${location.search}`;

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

/** The history of the browser router. `useHydrationEnd` ends its hydration. */
let active: HydrationHistory | undefined;

/** A browser history that keeps the rendered location until the end of the hydration. */
export const hydrationHistory = (win: Window): HydrationHistory => {
  const rendered = renderedLocation(win);
  let phase: Phase =
    rendered === undefined ? { kind: "hydrated" } : { kind: "hydrating", rendered, waiting: [] };
  const history = createBrowserHistory({
    window: win,
    parseLocation: () => {
      const { pathname, search } = phase.kind === "hydrating" ? phase.rendered : win.location;
      return parseHref(`${pathname}${search}${win.location.hash}`, win.history.state);
    },
  });
  const loadedIndex = history.location.state.__TSR_index;
  const { push, replace } = history;
  history.push = (...navigation) => {
    if (phase.kind === "hydrating") {
      phase.waiting.push(() => push(...navigation));
      return;
    }
    push(...navigation);
  };
  history.replace = (...navigation) => {
    if (phase.kind === "hydrating") {
      phase.waiting.push(() => replace(...navigation));
      return;
    }
    replace(...navigation);
  };
  // Without a subscriber, the router loads the next location itself at a push. Before the root
  // has hydrated, the router has no subscriber yet. This subscriber keeps that load away until
  // the end of the hydration: then the history does the waiting push, and the router loads it.
  const endHold = history.subscribe(() => undefined);
  readClientPathFrom(() => history.location.pathname);

  const endHydration = async (): Promise<void> => {
    if (phase.kind === "hydrated") {
      return;
    }
    const { rendered: held, waiting } = phase;
    // After a traversal, the held location has the state of the current entry.
    const currentLocation = history.location;
    phase = { kind: "hydrated" };
    endHold();
    const traversed =
      held.pathname !== win.location.pathname || held.search !== win.location.search;
    if (!traversed) {
      for (const navigate of waiting) {
        navigate();
      }
      return;
    }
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
    replace(nextLocation.href, win.history.state, { ignoreBlocker: true });
  };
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
