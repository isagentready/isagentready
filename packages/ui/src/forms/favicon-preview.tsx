import { useEffect, useRef, type ReactElement, type RefObject } from "react";
import { urlInputFavicon } from "../hooks/url-input-favicon.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";

/**
 * Connects a `FaviconPreview` to the URL input of the same container. The caller puts the ref on
 * the container.
 */
export const useFaviconPreview = <Container extends HTMLElement>(): RefObject<Container | null> => {
  const ref = useRef<Container>(null);
  useEffect(() => mountOn(ref, urlInputFavicon), []);
  return ref;
};

/** The globe before a URL input. The favicon of the typed domain replaces it. */
export const FaviconPreview = ({ className }: { readonly className: string }): ReactElement => (
  <span className={cx("flex shrink-0 items-center justify-center", className)} aria-hidden="true">
    <img alt="" className="hidden size-full rounded-sm object-contain" data-favicon-img="" />
    <span className="ph-globe size-full text-muted" data-favicon-icon="" />
    <span
      className="hidden font-display text-xs font-bold leading-none text-muted"
      data-favicon-initial=""
    />
  </span>
);
