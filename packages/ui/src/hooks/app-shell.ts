/**
 * The behaviours of the page shell: the mobile menu, the resources disclosure and the compact
 * navigation island. The Phoenix layout installed them in `app.js` and with JS commands.
 */
import type { DomHook } from "./use-dom-hook.ts";

const byId = (id: string): HTMLElement | null => document.getElementById(id);

const setAttributes = (id: string, attributes: Readonly<Record<string, string | null>>): void => {
  const element = byId(id);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null) {
      element?.removeAttribute(name);
    } else {
      element?.setAttribute(name, value);
    }
  }
};

/** Opens the mobile menu and makes the rest of the page inert. */
export const openMobileMenu = (): void => {
  const menu = byId("mobile-menu");
  menu?.style.setProperty("display", "flex");
  menu?.removeAttribute("inert");
  setAttributes("app-header", { inert: "", "aria-hidden": "true" });
  setAttributes("main-content", { inert: "", "aria-hidden": "true" });
  setAttributes("mobile-menu-open", { "aria-expanded": "true" });
  byId("mobile-menu-close")?.focus();
  byId("lang-toggle-mobile")?.dispatchEvent(new Event("tab:recalc"));
  byId("theme-toggle-mobile")?.dispatchEvent(new Event("tab:recalc"));
};

const resetMobileMenu = (restoreFocus: boolean): void => {
  const menu = byId("mobile-menu");
  menu?.style.removeProperty("display");
  menu?.setAttribute("inert", "");
  setAttributes("app-header", { inert: null, "aria-hidden": null });
  setAttributes("main-content", { inert: null, "aria-hidden": null });
  setAttributes("mobile-menu-open", { "aria-expanded": "false" });
  if (restoreFocus) {
    byId("mobile-menu-open")?.focus();
  }
};

/** Closes the mobile menu and returns the focus to the menu button. */
export const closeMobileMenu = (): void => resetMobileMenu(true);

/** Escape inside the open mobile menu clicks its close button. */
const mobileMenuEscape = (event: KeyboardEvent): void => {
  const menu = event.target instanceof Element ? event.target.closest("[data-mobile-menu]") : null;
  const close =
    menu?.getAttribute("aria-hidden") === "true"
      ? null
      : menu?.querySelector<HTMLElement>("[data-mobile-menu-close]");
  if (event.key === "Escape" && close !== null && close !== undefined) {
    event.preventDefault();
    event.stopImmediatePropagation();
    close.click();
  }
};

const resourcesSelector = "[data-resources-disclosure]";

/** Escape closes the open resources disclosure and returns the focus to its summary. */
const resourcesEscape = (event: KeyboardEvent): void => {
  const disclosure = document.querySelector(`${resourcesSelector}[open]`);
  if (event.key === "Escape" && disclosure !== null) {
    disclosure.removeAttribute("open");
    disclosure.querySelector<HTMLElement>("summary")?.focus();
  }
};

/** A click outside the disclosure, or on one of its links, closes it. */
const resourcesClick = (event: MouseEvent): void => {
  const disclosure = document.querySelector(`${resourcesSelector}[open]`);
  const target = event.target instanceof Element ? event.target : null;
  if (
    disclosure !== null &&
    target !== null &&
    (!disclosure.contains(target) || target.closest(`${resourcesSelector} a`) !== null)
  ) {
    disclosure.removeAttribute("open");
  }
};

/** Marks the navigation island compact when it does not fit next to the padding of the header. */
const headerReflow = (header: HTMLElement): (() => void) => {
  const island = header.querySelector("[data-nav-island]");
  if (island === null) {
    return () => undefined;
  }
  let frame: number | null = null;
  const update = (): void => {
    frame = null;
    island.removeAttribute("data-nav-compact");
    const style = window.getComputedStyle(header);
    const available =
      header.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight);
    if (island.scrollWidth > available) {
      island.setAttribute("data-nav-compact", "true");
    } else if (
      window.matchMedia("(min-width: 1024px)").matches &&
      byId("mobile-menu")?.style.display === "flex"
    ) {
      resetMobileMenu(false);
    }
  };
  const schedule = (): void => {
    frame ??= window.requestAnimationFrame(update);
  };
  const rootObserver = new MutationObserver(schedule);
  rootObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style"],
  });
  const sizeObserver = new ResizeObserver(schedule);
  sizeObserver.observe(header);
  for (const element of island.querySelectorAll("[data-desktop-navigation]")) {
    sizeObserver.observe(element);
  }
  window.addEventListener("resize", schedule, { passive: true });
  void document.fonts?.ready.then(schedule);
  schedule();
  return () => {
    window.removeEventListener("resize", schedule);
    rootObserver.disconnect();
    sizeObserver.disconnect();
    if (frame !== null) {
      window.cancelAnimationFrame(frame);
    }
  };
};

/** Installs the shell behaviours on the header element. */
export const appShell: DomHook<HTMLElement> = (header) => {
  document.addEventListener("keydown", mobileMenuEscape, true);
  document.addEventListener("keydown", resourcesEscape);
  document.addEventListener("click", resourcesClick);
  const stopReflow = headerReflow(header);
  return () => {
    document.removeEventListener("keydown", mobileMenuEscape, true);
    document.removeEventListener("keydown", resourcesEscape);
    document.removeEventListener("click", resourcesClick);
    stopReflow();
  };
};
