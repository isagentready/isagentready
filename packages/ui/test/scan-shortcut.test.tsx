// @vitest-environment happy-dom
/** Cmd+K and Ctrl+K open a scan field on each page, as the hint in the field says. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { AppNav } from "../src/layout/app-nav.tsx";

let root: Root | null = null;

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const render = (field: boolean): void => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    root = createRoot(container);
    root.render(
      <>
        <AppNav locale="en" currentPath="/" />
        <main>{field && <input id="field" data-scan-shortcut="" />}</main>
      </>,
    );
  });
};

const press = (init: KeyboardEventInit): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    document.body.dispatchEvent(event);
  });
  return event;
};

it.each([{ metaKey: true }, { ctrlKey: true }])("moves the focus to the scan field: %o", (key) => {
  render(true);
  expect(press({ key: "k", ...key }).defaultPrevented).toBe(true);
  expect(document.activeElement?.id).toBe("field");
});

it("shows the scan field of the navigation on a page without one", () => {
  render(false);
  const search = document.querySelector(".sub-nav-search");
  expect(search?.hasAttribute("hidden")).toBe(true);
  press({ key: "k", metaKey: true });
  expect(search?.hasAttribute("hidden")).toBe(false);
});

it("ignores the key without a modifier", () => {
  render(true);
  expect(press({ key: "k" }).defaultPrevented).toBe(false);
  expect(document.activeElement?.id).not.toBe("field");
});
