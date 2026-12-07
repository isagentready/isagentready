// @vitest-environment happy-dom
import { afterEach, expect, test } from "vite-plus/test";
import { activateRadarTarget } from "./radar-navigation.ts";

afterEach(() => {
  document.body.replaceChildren();
});

const stickyLayer = (height: number): HTMLElement => {
  const layer = document.createElement("div");
  layer.setAttribute("data-sticky-layer", "");
  layer.getBoundingClientRect = (): DOMRect => DOMRect.fromRect({ width: 100, height });
  return layer;
};

test("opens the details, scrolls below the sticky layers and focuses after a keyboard activation", () => {
  const target = document.createElement("details");
  target.id = "cat-discovery";
  const summary = document.createElement("summary");
  target.appendChild(summary);
  target.getBoundingClientRect = (): DOMRect =>
    DOMRect.fromRect({ y: 700, width: 100, height: 100 });
  // The Workers types add an `Element.append` overload, so the test uses `appendChild`.
  for (const element of [stickyLayer(64), stickyLayer(48), target]) {
    document.body.appendChild(element);
  }
  const scrollCalls: Array<ScrollToOptions> = [];
  const frames: Array<FrameRequestCallback> = [];

  const activated = activateRadarTarget("cat-discovery", {
    document,
    focus: true,
    requestAnimationFrame: (callback) => frames.push(callback),
    scrollTo: (options) => scrollCalls.push(options),
    scrollY: 120,
  });

  expect(activated).toBe(true);
  expect(target.open).toBe(true);
  expect(scrollCalls).toEqual([{ behavior: "smooth", top: 692 }]);
  expect(frames).toHaveLength(1);
  frames[0]?.(0);
  expect(document.activeElement).toBe(summary);
});

test("does nothing when the target is not a details element", () => {
  const scrollCalls: Array<ScrollToOptions> = [];
  const other = document.createElement("div");
  other.id = "cat-search";
  document.body.appendChild(other);
  expect(
    activateRadarTarget("cat-search", { scrollTo: (options) => scrollCalls.push(options) }),
  ).toBe(false);
  expect(activateRadarTarget("missing", { scrollTo: (options) => scrollCalls.push(options) })).toBe(
    false,
  );
  expect(scrollCalls).toEqual([]);
});
