/**
 * UrlInputFavicon: a favicon preview inside a URL input. After a pause in typing
 * (`data-debounce-ms`, default 400 ms), the favicon of the typed domain loads and then
 * replaces the current icon. Without a domain, the globe icon shows. When no favicon loads, the first letter of the domain shows.
 */
import { extractDomain, loadFavicon } from "./favicon.ts";
import type { DomHook } from "./use-dom-hook.ts";

type Parts = {
  readonly input: HTMLInputElement;
  readonly image: HTMLImageElement;
  readonly icon: Element;
  readonly initial: Element;
};

const partsOf = (element: HTMLElement): Parts | null => {
  const input = element.querySelector<HTMLInputElement>("input[data-url-input]");
  const image = element.querySelector<HTMLImageElement>("img[data-favicon-img]");
  const icon = element.querySelector("[data-favicon-icon]");
  const initial = element.querySelector("[data-favicon-initial]");
  return input === null || image === null || icon === null || initial === null
    ? null
    : { input, image, icon, initial };
};

const showOnly = (parts: Parts, visible: Element): void => {
  for (const part of [parts.image, parts.icon, parts.initial]) {
    part.classList.toggle("hidden", part !== visible);
  }
};

export const urlInputFavicon: DomHook<HTMLElement> = (element) => {
  const parts = partsOf(element);
  if (parts === null) {
    return () => undefined;
  }
  const delay = Number.parseInt(element.dataset["debounceMs"] ?? "400", 10);
  let currentDomain: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const resolve = (): void => {
    const domain = extractDomain(parts.input.value);
    if (domain === currentDomain) {
      return;
    }
    currentDomain = domain;
    if (domain === null) {
      showOnly(parts, parts.icon);
      return;
    }
    loadFavicon(parts.image, domain, {
      onSuccess: () => {
        if (currentDomain === domain) {
          showOnly(parts, parts.image);
        }
      },
      onError: () => {
        if (currentDomain !== domain) {
          return;
        }
        parts.initial.textContent = domain.charAt(0).toUpperCase();
        showOnly(parts, parts.initial);
      },
    });
  };

  const onInput = (): void => {
    clearTimeout(timer);
    timer = setTimeout(resolve, delay);
  };
  parts.input.addEventListener("input", onInput);
  if (parts.input.value !== "") {
    resolve();
  }
  return () => {
    clearTimeout(timer);
    parts.input.removeEventListener("input", onInput);
  };
};
