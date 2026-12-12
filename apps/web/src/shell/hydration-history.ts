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
 * - The router commits no location before the end of the hydration (issue 194). `holdCommits`
 *   holds each commit of a navigation.
 *
 * At the end of the hydration, the history reports the URL of the browser again:
 * - After a traversal of the visitor (a `popstate` event, or a URL that is not the rendered
 *   URL), the history drops the held commits: the visitor acted last. When the traversal changed
 *   the path or the query, the navigation blockers get it. When a blocker refuses it, the history
 *   goes back to the entry of the loaded document. Otherwise the history replaces the location,
 *   and the router renders the page of the new URL.
 * - Without a traversal, the router does each held commit in order. Each commit waits for the
 *   load of the commit before it, so each push makes its own history entry.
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

/** A commit of the router that waits for the end of the hydration. */
type HeldCommit = {
  /** Does the commit. */
  readonly run: () => Promise<void>;
  /** Settles the commit without a change of the location. */
  readonly drop: () => void;
};

/** The state of the history: the rendered location until the end of the hydration. */
type Phase =
  | {
      readonly kind: "hydrating";
      readonly rendered: PathAndQuery;
      /** The commits of the router, in the order of the calls. */
      readonly held: Array<HeldCommit>;
    }
  /** The router does the held commits, and a new commit waits behind them. */
  | { readonly kind: "releasing"; readonly held: Array<HeldCommit> }
  | { readonly kind: "hydrated" };

/** The router history, and the functions that hold commits and end the hydration. */
export type HydrationHistory = {
  readonly history: RouterHistory;
  /** Does the commit now, or after the end of the hydration. A traversal drops a held commit. */
  readonly afterHydration: (commit: () => Promise<void>) => Promise<void>;
  /** Reports the URL of the browser from now on. Only the first call has an effect. */
  readonly endHydration: () => Promise<void>;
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

/** The history of the browser router. `useHydrationEnd` ends its hydration. */
let active: HydrationHistory | undefined;

/** A browser history that keeps the rendered location until the end of the hydration. */
export const hydrationHistory = (win: Window): HydrationHistory => {
  const rendered = renderedLocation(win);
  let phase: Phase =
    rendered === undefined ? { kind: "hydrated" } : { kind: "hydrating", rendered, held: [] };
  /** True after a Back or a Forward of the visitor during the hydration. */
  let traversed = false;
  const history = createBrowserHistory({
    window: win,
    parseLocation: () => {
      const { pathname, search } = phase.kind === "hydrating" ? phase.rendered : win.location;
      return parseHref(`${pathname}${search}${win.location.hash}`, win.history.state);
    },
  });
  win.addEventListener("popstate", () => {
    traversed ||= phase.kind === "hydrating";
  });
  const loadedIndex = history.location.state.__TSR_index;
  readClientPathFrom(() => history.location.pathname);

  const afterHydration = (commit: () => Promise<void>): Promise<void> => {
    if (phase.kind === "hydrated") {
      return commit();
    }
    const { held } = phase;
    return new Promise((resolve, reject) => {
      held.push({ run: () => commit().then(resolve, reject), drop: resolve });
    });
  };

  /** Shows the entry of the traversal, or goes back when a blocker refuses it. */
  const followTraversal = async (currentLocation: HistoryLocation): Promise<void> => {
    const nextLocation = parseHref(
      `${win.location.pathname}${win.location.search}${win.location.hash}`,
      win.history.state,
    );
    const delta = nextLocation.state.__TSR_index - loadedIndex;
    const samePage = samePathAndQuery(currentLocation, win.location);
    // The visitor came back to the loaded entry: the router shows it already.
    if (delta === 0 && samePage) {
      return;
    }
    const action = delta === -1 ? "BACK" : delta === 1 ? "FORWARD" : "GO";
    // A change of the fragment only stays on the page. The history read the entry at the
    // `popstate` event, so the router can load it now. The blockers do not get it.
    if (samePage) {
      history.notify(action === "GO" ? { type: "GO", index: delta } : { type: action });
      return;
    }
    // Without a known distance, the history cannot go back to the loaded entry: `go(0)` reloads.
    if (
      delta !== 0 &&
      (await refused(history._getBlockers(), { currentLocation, nextLocation, action }))
    ) {
      history.go(-delta, { ignoreBlocker: true });
      return;
    }
    // The history reads the location only at its own changes: a replace makes it read the URL.
    history.replace(nextLocation.href, win.history.state, { ignoreBlocker: true });
  };

  const endHydration = async (): Promise<void> => {
    if (phase.kind !== "hydrating") {
      return;
    }
    const { rendered: held, held: commits } = phase;
    // After a traversal, the held location has the state of the current entry.
    const currentLocation = history.location;
    if (traversed || !samePathAndQuery(held, win.location)) {
      phase = { kind: "hydrated" };
      for (const commit of commits) {
        commit.drop();
      }
      await followTraversal(currentLocation);
      return;
    }
    phase = { kind: "releasing", held: commits };
    for (let next = commits.shift(); next !== undefined; next = commits.shift()) {
      // A failed commit does not stop the commits behind it. Its caller gets the failure.
      await next.run().catch(() => undefined);
    }
    phase = { kind: "hydrated" };
  };
  active = { history, afterHydration, endHydration };
  return active;
};

/** The history option of the router: a hydration history in the browser, none on the server. */
export const routerHistoryOption = (): { readonly history?: RouterHistory } =>
  typeof window === "undefined" ? {} : { history: hydrationHistory(window).history };

/**
 * Holds each commit of the router until the end of the hydration. A navigation before that ends
 * in a commit, also a navigation to the current location.
 */
export const holdCommits = <Options>(router: {
  commitLocation: (options: Options) => Promise<void>;
}): void => {
  const hydration = active;
  if (hydration === undefined) {
    return;
  }
  const commit = router.commitLocation;
  router.commitLocation = (options) => hydration.afterHydration(() => commit(options));
};

/** Ends the hydration of the browser router after the first commit of the calling component. */
export const useHydrationEnd = (): void => {
  useEffect(() => {
    void active?.endHydration();
  }, []);
};
