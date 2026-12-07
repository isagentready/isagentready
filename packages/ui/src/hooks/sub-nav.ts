/**
 * SubNav: the panel below the navigation island. It shows the breadcrumb, the scan search or the
 * settings. Events on the element switch the mode: `sub-nav:toggle-search`, `sub-nav:show-search`
 * (detail `focus_target`) and `sub-nav:toggle-settings`. Escape and a click outside close it.
 */
import { nextScrollState } from "./sub-nav-scroll.ts";
import type { DomHook } from "./use-dom-hook.ts";

type Mode = "closed" | "breadcrumb" | "search" | "settings";

type Parts = {
  readonly element: HTMLElement;
  readonly breadcrumb: HTMLElement | null;
  readonly search: HTMLElement | null;
  readonly settings: HTMLElement | null;
};

const setHidden = (parts: Parts, part: HTMLElement | null, hidden: boolean): void => {
  if (part === null) {
    return;
  }
  part.classList.toggle("hidden", hidden);
  if (part === parts.search || part === parts.settings) {
    part.toggleAttribute("hidden", hidden);
    part.toggleAttribute("inert", hidden);
    if (hidden) {
      part.setAttribute("aria-hidden", "true");
    } else {
      part.removeAttribute("aria-hidden");
    }
  }
};

const syncTriggers = (mode: Mode): void => {
  for (const trigger of document.querySelectorAll("[data-nav-scan-trigger]")) {
    trigger.setAttribute("aria-expanded", String(mode === "search"));
  }
  for (const trigger of document.querySelectorAll("[data-nav-settings-trigger]")) {
    trigger.setAttribute("aria-expanded", String(mode === "settings"));
  }
};

const visible = (part: HTMLElement | null): boolean =>
  part !== null && !part.classList.contains("hidden");

const current = (parts: Parts): Mode => {
  if (!parts.element.classList.contains("sub-nav-open")) {
    return "closed";
  }
  const modes: ReadonlyArray<readonly [Mode, HTMLElement | null]> = [
    ["settings", parts.settings],
    ["search", parts.search],
    ["breadcrumb", parts.breadcrumb],
  ];
  return modes.find(([, part]) => visible(part))?.[0] ?? "closed";
};

const afterShow: Readonly<Record<Mode, (parts: Parts) => void>> = {
  closed: () => undefined,
  breadcrumb: () => undefined,
  search: (parts) => {
    requestAnimationFrame(() =>
      parts.element
        .querySelector<HTMLInputElement>(".sub-nav-search input[data-url-input]")
        ?.focus(),
    );
  },
  settings: () => {
    requestAnimationFrame(() => {
      document.getElementById("settings-lang")?.dispatchEvent(new Event("tab:recalc"));
      document.getElementById("settings-theme")?.dispatchEvent(new Event("tab:recalc"));
    });
  },
};

const show = (parts: Parts, mode: Mode): void => {
  parts.element.classList.remove("sub-nav-tucked");
  for (const part of [parts.breadcrumb, parts.search, parts.settings]) {
    setHidden(parts, part, true);
  }
  parts.element.classList.toggle("sub-nav-open", mode !== "closed");
  const shown: Readonly<Record<Mode, HTMLElement | null>> = {
    closed: null,
    breadcrumb: parts.breadcrumb,
    search: parts.search,
    settings: parts.settings,
  };
  setHidden(parts, shown[mode], false);
  syncTriggers(mode);
  afterShow[mode](parts);
};

/** The `focus_target` selector in the detail of a custom event. */
const focusSelector = (event: Event): string | null => {
  const detail: unknown = event instanceof CustomEvent ? event.detail : null;
  const selector: unknown =
    typeof detail === "object" && detail !== null ? Reflect.get(detail, "focus_target") : null;
  return typeof selector === "string" ? selector : null;
};

/** The focused scan or settings trigger of the navigation, if the focus is on one. */
const focusedTrigger = (): HTMLElement | null => {
  const active = document.activeElement;
  return active instanceof HTMLElement &&
    active.matches("[data-nav-scan-trigger], [data-nav-settings-trigger]")
    ? active
    : null;
};

const focusTarget = (event: Event): HTMLElement | null => {
  const selector = focusSelector(event);
  const requested = selector === null ? null : document.querySelector<HTMLElement>(selector);
  return requested ?? focusedTrigger();
};

const listen = (
  target: EventTarget,
  type: string,
  handler: (event: Event) => void,
  options?: AddEventListenerOptions,
): (() => void) => {
  target.addEventListener(type, handler, options);
  return () => target.removeEventListener(type, handler);
};

export const subNav: DomHook<HTMLElement> = (element) => {
  const parts: Parts = {
    element,
    breadcrumb: element.querySelector("[data-breadcrumb]"),
    search: element.querySelector(".sub-nav-search"),
    settings: element.querySelector(".sub-nav-settings"),
  };
  const defaultMode = (): Mode => (parts.breadcrumb === null ? "closed" : "breadcrumb");
  let opener: HTMLElement | null = null;
  let anchorY = window.scrollY;

  const closeActive = (): void => {
    show(parts, defaultMode());
    opener?.focus({ preventScroll: true });
    opener = null;
  };
  const openPanel = (mode: "search" | "settings", event: Event): void => {
    opener = focusTarget(event);
    show(parts, mode);
  };
  const onEscape = (event: Event): void => {
    const mode = current(parts);
    if (
      event instanceof KeyboardEvent &&
      event.key === "Escape" &&
      (mode === "search" || mode === "settings")
    ) {
      closeActive();
    }
  };
  const onClickOutside = (event: Event): void => {
    const header = document.getElementById("app-header");
    if (
      current(parts) === "settings" &&
      header !== null &&
      event.target instanceof Node &&
      !header.contains(event.target)
    ) {
      opener = null;
      show(parts, defaultMode());
    }
  };
  const onScroll = (): void => {
    const y = window.scrollY;
    const tucked = element.classList.contains("sub-nav-tucked");
    const next =
      current(parts) !== "breadcrumb" || element.contains(document.activeElement)
        ? { anchorY: y, tucked }
        : nextScrollState({ anchorY, y, tucked });
    anchorY = next.anchorY;
    element.classList.toggle("sub-nav-tucked", next.tucked);
  };

  const stops = [
    listen(element, "sub-nav:toggle-search", (event) =>
      current(parts) === "search" ? closeActive() : openPanel("search", event),
    ),
    listen(element, "sub-nav:show-search", (event) => openPanel("search", event)),
    listen(element, "sub-nav:toggle-settings", (event) =>
      current(parts) === "settings" ? closeActive() : openPanel("settings", event),
    ),
    listen(element, "focusin", () => element.classList.remove("sub-nav-tucked")),
    listen(document, "keydown", onEscape),
    listen(document, "click", onClickOutside),
    listen(window, "scroll", onScroll, { passive: true }),
  ];
  return () => {
    syncTriggers("closed");
    for (const stop of stops) {
      stop();
    }
  };
};
