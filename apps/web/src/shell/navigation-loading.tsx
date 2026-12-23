import { NavLoading } from "@isagentready/ui/layout/nav-loading";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useState, type ReactElement } from "react";

/** The time in milliseconds before the sign shows. A page that is ready sooner shows no sign. */
const signDelay = 300;

type RouterLocations = {
  readonly isLoading: boolean;
  readonly location: { readonly href: string };
  readonly resolvedLocation?: { readonly href: string } | undefined;
};

/**
 * The address that the router loads, when it is not the address on the screen. A page that gets new
 * data for its own address, such as a scan in progress, is not a navigation.
 */
const loadingAddress = ({
  isLoading,
  location,
  resolvedLocation,
}: RouterLocations): string | null =>
  isLoading && resolvedLocation !== undefined && location.href !== resolvedLocation.href
    ? location.href
    : null;

/** True after `signDelay`, counted from the moment that `active` becomes true. */
const useLate = (active: boolean): boolean => {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const timer = setTimeout(() => setLate(true), signDelay);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [active]);
  return active && late;
};

/**
 * True when the load of `address` became the load of a document, for example after a redirect to
 * another site. The browser then shows its own sign. The router waits for the new document, also
 * when the visitor stops that load or comes back to this page.
 */
const useDocumentLoad = (address: string | null): boolean => {
  const [left, setLeft] = useState<string | null>(null);
  useEffect(() => {
    if (address === null) {
      return undefined;
    }
    // The listener exists only during a load, because it can keep a page out of the page cache.
    const leave = (): void => setLeft(address);
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", leave);
      setLeft(null);
    };
  }, [address]);
  return address !== null && left === address;
};

/** The loading sign of a client navigation that takes longer than `signDelay`. */
export const NavigationLoading = (): ReactElement => {
  const address = useRouterState({ select: loadingAddress });
  const late = useLate(address !== null);
  const loadsDocument = useDocumentLoad(address);
  return <NavLoading shown={late && !loadsDocument} />;
};
