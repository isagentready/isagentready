/**
 * PlatformTabs: a platform selector whose choice persists in `localStorage` under
 * `data-storage-key` (default `skill-platform`). Instances with the same key stay in step.
 * The tab bar handles the keyboard. This behaviour handles clicks, the panels and the copy text.
 * Inside a `data-install-row` element, a click that changes the tab dispatches the
 * `installTabSelectedEvent` usage event. A click on the current tab, a restored choice and a
 * synced choice dispatch nothing.
 */
import { createPlatformTabsController } from "./platform-tabs-controller.ts";
import { installTabSelectedDetail, installTabSelectedEvent } from "../lib/usage-events.ts";
import { readStorage, writeStorage } from "./storage.ts";
import type { DomHook } from "./use-dom-hook.ts";

const tabSelector = "[role='tab'][data-value]";
const displaySelector = "[data-command-display][data-platform]";

const tabs = (element: HTMLElement): ReadonlyArray<HTMLElement> => [
  ...element.querySelectorAll<HTMLElement>(tabSelector),
];
const displays = (element: HTMLElement): ReadonlyArray<HTMLElement> => [
  ...element.querySelectorAll<HTMLElement>(displaySelector),
];

const platforms = (element: HTMLElement): ReadonlyArray<string> => {
  const fromTabs = tabs(element).map((tab) => tab.dataset["value"] ?? "");
  const values =
    fromTabs.length > 0
      ? fromTabs
      : displays(element).map((display) => display.dataset["platform"] ?? "");
  return [...new Set(values)];
};

const currentPlatform = (element: HTMLElement): string | null => {
  const selected = tabs(element).find((tab) => tab.getAttribute("aria-selected") === "true");
  const visible = displays(element).find(
    (display) => !display.hidden && !display.classList.contains("hidden"),
  );
  return selected?.dataset["value"] ?? visible?.dataset["platform"] ?? null;
};

const show = (element: HTMLElement, platform: string): void => {
  for (const tab of tabs(element)) {
    const active = tab.dataset["value"] === platform;
    tab.setAttribute("aria-selected", String(active));
    tab.setAttribute("tabindex", active ? "0" : "-1");
    tab.classList.toggle("active-platform", active);
  }
  for (const display of element.querySelectorAll<HTMLElement>("[data-command-display]")) {
    const active = display.dataset["platform"] === platform;
    display.hidden = !active;
    display.classList.toggle("hidden", !active);
  }
  const command = displays(element).find((display) => display.dataset["platform"] === platform);
  for (const button of element.querySelectorAll<HTMLElement>("[data-copy-platform]")) {
    if (command !== undefined) {
      button.dataset["copyText"] = command.dataset["command"] ?? command.textContent.trim();
    }
    if (button.dataset["copySnippet"] !== undefined) {
      button.dataset["copySnippet"] = platform;
    }
  }
};

export const platformTabs: DomHook<HTMLElement> = (element) => {
  const storageKey = element.dataset["storageKey"] ?? "skill-platform";
  const activate = (requested: string | null): void => {
    const platform = controller.resolve(requested, currentPlatform(element), platforms(element));
    if (platform !== null) {
      show(element, platform);
    }
  };
  const controller = createPlatformTabsController({
    activate,
    persist: (platform) => void writeStorage("localStorage", storageKey, platform),
  });
  const onClick = (event: MouseEvent): void => {
    const tab =
      event.target instanceof Element ? event.target.closest<HTMLElement>(tabSelector) : null;
    if (tab !== null && element.contains(tab)) {
      const platform = tab.dataset["value"] ?? "";
      const changed = platform !== currentPlatform(element);
      controller.select(platform);
      const detail = changed ? installTabSelectedDetail(element, platform) : null;
      if (detail !== null) {
        element.dispatchEvent(new CustomEvent(installTabSelectedEvent, { bubbles: true, detail }));
      }
    }
  };
  const onStorage = (event: StorageEvent): void => {
    if (event.key === storageKey && event.newValue !== null) {
      activate(event.newValue);
    }
  };
  element.addEventListener("click", onClick);
  window.addEventListener("storage", onStorage);
  void readStorage("localStorage", storageKey).then(activate);
  return () => {
    element.removeEventListener("click", onClick);
    window.removeEventListener("storage", onStorage);
  };
};
