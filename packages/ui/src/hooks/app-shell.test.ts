// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { appShell, openMobileMenu } from "./app-shell.ts";

let stop: () => void = () => undefined;

const element = (html: string): HTMLElement => {
  const container = document.createElement("div");
  container.innerHTML = html;
  const first = container.firstElementChild;
  return first instanceof HTMLElement ? first : container;
};

beforeEach(() => {
  const header = element('<header id="app-header"><nav></nav></header>');
  document.body.appendChild(header);
  stop = appShell(header);
});

afterEach(() => {
  stop();
  document.body.replaceChildren();
});

const escape = (target: EventTarget): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};

test("Escape inside the open mobile menu clicks its close button and stops other handlers", () => {
  const menu = element(
    '<div data-mobile-menu><button data-mobile-menu-close>Close</button><a href="/x">Link</a></div>',
  );
  document.body.appendChild(menu);
  const calls: Array<string> = [];
  menu.querySelector("button")?.addEventListener("click", () => calls.push("close"));
  // A bubble handler on an ancestor runs before a document handler that does not capture.
  document.body.addEventListener("keydown", () => calls.push("search close"));
  const event = escape(menu.querySelector("a") ?? menu);
  expect(calls).toEqual(["close"]);
  expect(event.defaultPrevented).toBe(true);
});

test("Escape in a hidden mobile menu does nothing", () => {
  const menu = element(
    '<div data-mobile-menu aria-hidden="true"><button data-mobile-menu-close>Close</button></div>',
  );
  document.body.appendChild(menu);
  const calls: Array<string> = [];
  menu.querySelector("button")?.addEventListener("click", () => calls.push("close"));
  const event = escape(menu.querySelector("button") ?? menu);
  expect(calls).toEqual([]);
  expect(event.defaultPrevented).toBe(false);
});

test("Escape closes the open resources disclosure and focuses its summary", () => {
  const disclosure = element(
    '<details data-resources-disclosure open><summary>Resources</summary><a href="/blog">Blog</a></details>',
  );
  document.body.appendChild(disclosure);
  escape(document.body);
  expect(disclosure.hasAttribute("open")).toBe(false);
  expect(document.activeElement).toBe(disclosure.querySelector("summary"));
});

test("a click on a link or outside closes the resources disclosure", () => {
  const disclosure = element(
    '<details data-resources-disclosure open><summary>Resources</summary><a href="#blog">Blog</a></details>',
  );
  document.body.appendChild(disclosure);
  disclosure.querySelector("summary")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  disclosure.setAttribute("open", "");
  document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(disclosure.hasAttribute("open")).toBe(false);
  disclosure.setAttribute("open", "");
  disclosure.querySelector("a")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(disclosure.hasAttribute("open")).toBe(false);
});

test("the cleanup removes the handlers", () => {
  stop();
  stop = () => undefined;
  const disclosure = element(
    "<details data-resources-disclosure open><summary>Resources</summary></details>",
  );
  document.body.appendChild(disclosure);
  escape(document.body);
  expect(disclosure.hasAttribute("open")).toBe(true);
});

test("widening to desktop closes an open mobile menu and restores main content", async () => {
  stop();
  document.body.innerHTML = `
    <header id="app-header"><div data-nav-island=""><button id="mobile-menu-open" aria-expanded="false">Open</button></div></header>
    <main id="main-content"></main>
    <div id="mobile-menu" data-mobile-menu="" inert><button id="mobile-menu-close">Close</button></div>
  `;
  const header = document.getElementById("app-header");
  const main = document.getElementById("main-content");
  const menu = document.getElementById("mobile-menu");
  expect(header).not.toBeNull();
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: true,
    media: "(min-width: 1024px)",
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  });
  if (header !== null) {
    stop = appShell(header);
  }
  openMobileMenu();
  expect(main?.hasAttribute("inert")).toBe(true);

  window.dispatchEvent(new Event("resize"));
  await new Promise((resolve) => {
    setTimeout(resolve, 40);
  });

  expect(menu?.style.display).toBe("");
  expect(menu?.hasAttribute("inert")).toBe(true);
  expect(main?.hasAttribute("inert")).toBe(false);
  expect(header?.hasAttribute("inert")).toBe(false);
  vi.restoreAllMocks();
});
