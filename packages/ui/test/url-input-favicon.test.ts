// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { urlInputFavicon } from "../src/hooks/url-input-favicon.ts";

const mount = () => {
  document.body.innerHTML = `<div>
    <img class="hidden" data-favicon-img /><i data-favicon-icon></i>
    <b class="hidden" data-favicon-initial></b><input data-url-input /></div>`;
  const part = <E extends Element>(selector: string): E =>
    document.querySelector<E>(selector) ?? expect.unreachable(selector);
  const image = part<HTMLImageElement>("img");
  const input = part<HTMLInputElement>("input");
  const stop = urlInputFavicon(part<HTMLElement>("div"));
  return {
    image,
    stop,
    initial: part("b"),
    type: (value: string): void => {
      input.value = value;
      input.dispatchEvent(new Event("input"));
      vi.advanceTimersByTime(400);
    },
    visible: (): ReadonlyArray<string> =>
      [...document.querySelectorAll("img, i, b")]
        .filter((element) => !element.classList.contains("hidden"))
        .map((element) => element.tagName),
  };
};

describe("the favicon preview of a URL input", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps the globe until the favicon of the typed domain is loaded", () => {
    const { image, stop, type, visible } = mount();
    type("www.example.org/path");
    expect(image.getAttribute("src")).toBe("/favicon/example.org");
    expect(visible()).toEqual(["I"]);
    image.onload?.(new Event("load"));
    expect(visible()).toEqual(["IMG"]);
    stop();
  });

  it("shows the first letter when the website has no favicon", () => {
    const { image, initial, stop, type, visible } = mount();
    type("example.org");
    image.onerror?.(new Event("error"));
    expect(visible()).toEqual(["B"]);
    expect(initial.textContent).toBe("E");
    stop();
  });

  it("keeps the globe when a favicon loads after the person cleared the input", () => {
    const { image, stop, type, visible } = mount();
    type("example.org");
    type("");
    image.onload?.(new Event("load"));
    expect(visible()).toEqual(["I"]);
    image.onerror?.(new Event("error"));
    expect(visible()).toEqual(["I"]);
    stop();
  });
});
