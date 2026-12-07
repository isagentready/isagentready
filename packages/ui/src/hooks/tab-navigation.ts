/**
 * TabNavigation: keyboard navigation and the sliding indicator of the tab bar.
 *
 * 1. Roving tabindex for `role="tab"` and `role="radio"` items. The focused item is also activated.
 * 2. A `[data-tab-indicator]` child slides to the active item.
 * 3. With `data-observe-attr` and `data-observe-el`, the active item follows an attribute of
 *    another element, for example `data-theme` on `<html>`.
 */
import { nextRovingIndex, rovingItemSelector, selectionAttribute } from "./roving-focus.ts";
import { takeStorage, writeStorage } from "./storage.ts";
import type { DomHook } from "./use-dom-hook.ts";

type Position = { readonly left: string; readonly width: string };

const items = (element: HTMLElement): ReadonlyArray<HTMLElement> => [
  ...element.querySelectorAll<HTMLElement>(rovingItemSelector),
];

const onKeydown = (element: HTMLElement, event: KeyboardEvent): void => {
  const list = items(element);
  const current = list.findIndex((item) => item === document.activeElement);
  const role = list[current]?.getAttribute("role") ?? null;
  const next = nextRovingIndex(event.key, current, list.length, role);
  const target = next === null ? undefined : list[next];
  if (target !== undefined) {
    event.preventDefault();
    target.focus();
    target.click();
  }
};

/** Marks the item whose `data-value` equals the attribute value. No attribute means `system`. */
const syncFromAttribute = (element: HTMLElement, observed: Element, attribute: string): void => {
  const value = observed.getAttribute(attribute) ?? "system";
  for (const item of items(element)) {
    const active = item.dataset["value"] === value;
    item.setAttribute(selectionAttribute(item.getAttribute("role")), String(active));
    item.setAttribute("tabindex", active ? "0" : "-1");
  }
};

const isWrapped = (element: HTMLElement): boolean => {
  const list = items(element);
  const first = list[0];
  if (first === undefined || list.length < 2) {
    return false;
  }
  const firstTop = first.getBoundingClientRect().top;
  return list.some((entry) => Math.abs(entry.getBoundingClientRect().top - firstTop) > 1);
};

const moveToActive = (element: HTMLElement, indicator: HTMLElement, animate: boolean): void => {
  const selector =
    element.dataset["activeSelector"] ?? '[aria-selected="true"], [aria-checked="true"]';
  const active = element.querySelector(selector);
  if (active === null) {
    return;
  }
  const track = element.getBoundingClientRect();
  const item = active.getBoundingClientRect();
  if (!animate) {
    indicator.style.transition = "none";
  }
  indicator.style.left = `${item.left - track.left + element.scrollLeft}px`;
  indicator.style.width = `${item.width}px`;
  if (isWrapped(element)) {
    indicator.style.top = `${item.top - track.top + element.scrollTop}px`;
    indicator.style.height = `${item.height}px`;
    indicator.style.bottom = "auto";
  } else {
    indicator.style.top = "";
    indicator.style.height = "";
    indicator.style.bottom = "";
  }
  indicator.style.opacity = "1";
  if (!animate) {
    void indicator.offsetHeight;
    indicator.style.transition = "";
  }
};

const isPosition = (value: unknown): value is Position =>
  typeof value === "object" &&
  value !== null &&
  "left" in value &&
  "width" in value &&
  typeof value.left === "string" &&
  typeof value.width === "string";

const parsePosition = (raw: string | null): Promise<Position | null> =>
  Promise.resolve(raw)
    .then((text): unknown => (text === null ? null : JSON.parse(text)))
    .then((value) => (isPosition(value) ? value : null))
    .catch(() => null);

/** Starts the indicator at the position of the previous page, then slides it to the active item. */
const initIndicator = async (
  element: HTMLElement,
  indicator: HTMLElement,
  storageKey: string | null,
): Promise<void> => {
  const previous =
    storageKey === null
      ? null
      : await parsePosition(await takeStorage("sessionStorage", storageKey));
  if (previous === null) {
    moveToActive(element, indicator, false);
    return;
  }
  indicator.style.transition = "none";
  indicator.style.left = previous.left;
  indicator.style.width = previous.width;
  indicator.style.opacity = "1";
  void indicator.offsetHeight;
  indicator.style.transition = "";
  requestAnimationFrame(() => moveToActive(element, indicator, true));
};

const observeAttribute = (element: HTMLElement, onChange: () => void): (() => void) => {
  const attribute = element.dataset["observeAttr"];
  const selector = element.dataset["observeEl"];
  const observed =
    attribute === undefined || selector === undefined ? null : document.querySelector(selector);
  if (attribute === undefined || observed === null) {
    return () => undefined;
  }
  syncFromAttribute(element, observed, attribute);
  const observer = new MutationObserver(() => {
    syncFromAttribute(element, observed, attribute);
    onChange();
  });
  observer.observe(observed, { attributes: true, attributeFilter: [attribute] });
  return () => observer.disconnect();
};

const trackIndicator = (element: HTMLElement, indicator: HTMLElement): (() => void) => {
  const storageKey = element.hasAttribute("data-static-indicator") ? null : `tab-nav:${element.id}`;
  const onResize = (): void => moveToActive(element, indicator, false);
  const onRecalc = (): void => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => moveToActive(element, indicator, false)),
    );
  };
  // Before a page navigation, the indicator saves its position for the slide on the next page.
  const beforeNavigation = (): void => {
    if (storageKey !== null) {
      void writeStorage(
        "sessionStorage",
        storageKey,
        JSON.stringify({ left: indicator.style.left, width: indicator.style.width }),
      );
    }
  };
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("pagehide", beforeNavigation);
  element.addEventListener("tab:recalc", onRecalc);
  requestAnimationFrame(() => void initIndicator(element, indicator, storageKey));
  return () => {
    beforeNavigation();
    window.removeEventListener("resize", onResize);
    window.removeEventListener("pagehide", beforeNavigation);
    element.removeEventListener("tab:recalc", onRecalc);
  };
};

export const tabNavigation: DomHook<HTMLElement> = (element) => {
  const indicator = element.querySelector<HTMLElement>("[data-tab-indicator]");
  const keydown = (event: KeyboardEvent): void => onKeydown(element, event);
  element.addEventListener("keydown", keydown);
  const stopObserving = observeAttribute(element, () => {
    if (indicator !== null) {
      moveToActive(element, indicator, true);
    }
  });
  const stopIndicator = indicator === null ? () => undefined : trackIndicator(element, indicator);
  return () => {
    element.removeEventListener("keydown", keydown);
    stopObserving();
    stopIndicator();
  };
};
