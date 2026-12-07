// @vitest-environment happy-dom
import { afterEach, expect, test } from "vite-plus/test";
import { subNav } from "./sub-nav.ts";

let stop: () => void = () => undefined;

const queryHtml = (
  root: { readonly querySelector: (selector: string) => unknown },
  selector: string,
): HTMLElement => {
  const found = root.querySelector(selector);
  expect(found).toBeInstanceOf(HTMLElement);
  return found instanceof HTMLElement ? found : document.createElement("div");
};

const setupSubNav = () => {
  document.body.innerHTML = `
    <header id="app-header">
      <button id="nav-settings-desktop" data-nav-settings-trigger="" aria-expanded="false" aria-controls="sub-nav">Settings</button>
      <button id="nav-scan-desktop" data-nav-scan-trigger="" aria-expanded="false" aria-controls="sub-nav">Scan Now</button>
      <div id="sub-nav" class="sub-nav-panel">
        <div class="sub-nav-search hidden" hidden aria-hidden="true" inert>
          <input data-url-input="" />
        </div>
        <div class="sub-nav-settings hidden" hidden aria-hidden="true" inert>
          <button id="theme-dark" type="button">Dark</button>
        </div>
      </div>
    </header>
  `;
  const panel = queryHtml(document, "#sub-nav");
  stop = subNav(panel);
  return {
    panel,
    settingsBtn: queryHtml(document, "#nav-settings-desktop"),
    scanBtn: queryHtml(document, "#nav-scan-desktop"),
    settingsPart: queryHtml(panel, ".sub-nav-settings"),
    darkBtn: queryHtml(document, "#theme-dark"),
  };
};

afterEach(() => {
  stop();
  stop = () => undefined;
  document.body.replaceChildren();
});

test("toggling settings syncs aria-expanded, inert, and restores focus on Escape", () => {
  const { panel, settingsBtn, settingsPart, darkBtn } = setupSubNav();
  settingsBtn.focus();
  panel.dispatchEvent(
    new CustomEvent("sub-nav:toggle-settings", {
      detail: { focus_target: "#nav-settings-desktop" },
    }),
  );

  expect(settingsBtn.getAttribute("aria-expanded")).toBe("true");
  expect(settingsPart.hasAttribute("inert")).toBe(false);
  expect(settingsPart.getAttribute("aria-hidden")).toBeNull();

  darkBtn.focus();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  expect(settingsBtn.getAttribute("aria-expanded")).toBe("false");
  expect(settingsPart.hasAttribute("inert")).toBe(true);
  expect(settingsPart.getAttribute("aria-hidden")).toBe("true");
  expect(document.activeElement).toBe(settingsBtn);
});

test("toggling search syncs aria-expanded on the scan trigger", () => {
  const { panel, scanBtn } = setupSubNav();
  panel.dispatchEvent(
    new CustomEvent("sub-nav:toggle-search", { detail: { focus_target: "#nav-scan-desktop" } }),
  );
  expect(scanBtn.getAttribute("aria-expanded")).toBe("true");

  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(scanBtn.getAttribute("aria-expanded")).toBe("false");
});
