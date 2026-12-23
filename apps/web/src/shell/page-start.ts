/**
 * The scroll position at the start of a page.
 *
 * The router scrolls to the top after a navigation to another page, and it restores the position
 * after a Back, a Forward or a reload. This module adds two rules that the router does not have:
 *
 * - A link to the page that is already open goes to the start of the page: the target of the
 *   fragment, or the top. The router loads such a page again and restores its position, but a
 *   browser without a router goes to the start.
 * - A link to another page goes to the top when the new page has no target for the fragment. The
 *   router then keeps the position of the previous page.
 *
 * A trackpad that coasts can still move the new page. No browser tells a page which wheel events
 * come from the momentum. A rule that drops those events also drops wheel steps of the visitor.
 */
import type { AnyRouter, ParsedLocation, RouterHistory } from "@tanstack/react-router";

/** The options of a navigation that keep the scroll position. */
type NavigationOptions = {
  readonly replace?: boolean | undefined;
  readonly resetScroll?: boolean | undefined;
  readonly hashScrollIntoView?: boolean | ScrollIntoViewOptions | undefined;
};

const keepsPosition = ({ replace, resetScroll, hashScrollIntoView }: NavigationOptions): boolean =>
  replace === true || resetScroll === false || hashScrollIntoView === false;

/** Runs a navigation of the router with the rules of this module. */
type PageStart = (options: NavigationOptions, navigate: () => Promise<void>) => Promise<void>;

const scrollTo = (top: number): void => {
  window.scrollTo({ top, behavior: "instant" });
};

/**
 * Goes to the target of the fragment, or to the top of the page without a fragment. A fragment
 * without a target moves nothing, as in a browser without a router.
 */
const goToStart = (hash: string): void => {
  if (hash === "") {
    scrollTo(0);
  } else {
    document.getElementById(hash)?.scrollIntoView({ behavior: "instant" });
  }
  // The router saves a position only after a scroll event, and the browser sends that event later.
  document.dispatchEvent(new Event("scroll"));
};

/** A load of the router: from the page on the screen, if there is one, to the next page. */
type Load = {
  readonly fromLocation?: ParsedLocation | undefined;
  readonly toLocation: ParsedLocation;
};

/** True when the load keeps the history entry. The router then loads the open page again. */
const keepsEntry = ({ fromLocation, toLocation }: Load): boolean =>
  fromLocation?.state.__TSR_key === toLocation.state.__TSR_key;

/** True when the load shows another path or another query. A fragment is on the same page. */
const opensOtherPage = ({ fromLocation, toLocation }: Load): boolean =>
  fromLocation !== undefined &&
  (fromLocation.pathname !== toLocation.pathname ||
    fromLocation.searchStr !== toLocation.searchStr);

/** True when the load shows another page, and that page has no target for the fragment. */
const missesTarget = (load: Load): boolean => {
  const { hash } = load.toLocation;
  return opensOtherPage(load) && hash !== "" && document.getElementById(hash) === null;
};

/** Adds the rules of this module to the router. The server has no scroll position. */
export const pageStart = (router: AnyRouter): PageStart => {
  if (typeof window === "undefined") {
    return (_options, navigate) => navigate();
  }
  /** True while `navigate` runs for a link. The router pushes the entry or starts a load then. */
  let followsLink = false;
  /** True when the last change of the history is the entry of a link, not a Back for example. */
  let isLinkEntry = false;
  /** The position of an open page that loads again, or `null` for each other load. */
  let restartedAt: number | null = null;
  const history: RouterHistory = router.history;
  history.subscribe(() => {
    isLinkEntry = followsLink;
  });
  // The router decides if a link goes to the open page. It then keeps the history entry. A
  // navigation that a blocker refuses does not come here. The router saves the position of the
  // entry at the next event, so it saves and restores the start of the page.
  router.subscribe("onBeforeNavigate", (load) => {
    restartedAt = null;
    if (followsLink && keepsEntry(load)) {
      goToStart(load.toLocation.hash);
      restartedAt = window.scrollY;
    }
  });
  // The visitor can scroll during the load of an open page. The router then restores the start, so
  // this module keeps the position from the moment before that restore.
  router.subscribe("onResolved", () => {
    if (restartedAt !== null) {
      restartedAt = window.scrollY;
    }
  });
  // The router subscribed before this module, so its position is set here.
  router.subscribe("onRendered", (load) => {
    if (restartedAt !== null) {
      scrollTo(restartedAt);
      restartedAt = null;
    } else if (isLinkEntry && missesTarget(load)) {
      scrollTo(0);
    }
  });
  return (options, navigate) => {
    followsLink = !keepsPosition(options);
    const done = navigate();
    followsLink = false;
    return done;
  };
};
