/**
 * FaviconFallback: loads the favicon of `data-domain` into the `[data-favicon-img]` child and
 * shows the `[data-favicon-initial]` letter when no favicon loads.
 */
import { loadFavicon } from "./favicon.ts";
import type { DomHook } from "./use-dom-hook.ts";

export const faviconFallback: DomHook<HTMLElement> = (element) => {
  const image = element.querySelector<HTMLImageElement>("img[data-favicon-img]");
  const initial = element.querySelector("[data-favicon-initial]");
  const domain = element.dataset["domain"];
  if (image === null || domain === undefined) {
    return () => undefined;
  }
  loadFavicon(image, domain, {
    onSuccess: () => {
      image.classList.remove("hidden");
      initial?.classList.add("hidden");
    },
    onError: () => {
      image.classList.add("hidden");
      initial?.classList.remove("hidden");
    },
  });
  return () => undefined;
};
