// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { tabNavigation } from "./tab-navigation.ts";

let stop: () => void = () => undefined;

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  new DOMRect(left, top, width, height);

const makeTrack = (
  className: string,
  trackRect: DOMRect,
  itemRects: ReadonlyArray<DOMRect>,
  activeIndex: number,
  scrollLeft = 0,
): { readonly track: HTMLDivElement; readonly indicator: HTMLDivElement } => {
  const track = document.createElement("div");
  track.id = "test-tabs";
  track.className = className;
  track.setAttribute("data-static-indicator", "");
  track.scrollLeft = scrollLeft;
  vi.spyOn(track, "getBoundingClientRect").mockReturnValue(trackRect);

  const indicator = document.createElement("div");
  indicator.setAttribute("data-tab-indicator", "");
  track.appendChild(indicator);

  for (const [index, itemRect] of itemRects.entries()) {
    const button = document.createElement("button");
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(index === activeIndex));
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue(itemRect);
    track.appendChild(button);
  }

  document.body.appendChild(track);
  return { track, indicator };
};

const flushFrames = async (): Promise<void> => {
  await new Promise((resolve) => {
    setTimeout(resolve, 40);
  });
};

afterEach(() => {
  stop();
  stop = () => undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test("includes scrollLeft when positioning the indicator inside a scrolled tab track", async () => {
  const { track, indicator } = makeTrack(
    "relative flex items-center overflow-x-auto",
    rect(32, 100, 326, 44),
    [rect(-32, 104, 156, 36), rect(128, 104, 226, 36)],
    1,
    68,
  );
  stop = tabNavigation(track);
  await flushFrames();

  expect(indicator.style.left).toBe("164px");
  expect(indicator.style.width).toBe("226px");
});

test("aligns top and height when the active tab wraps onto a second row", async () => {
  const { track, indicator } = makeTrack(
    "relative flex items-center flex-wrap",
    rect(32, 100, 326, 84),
    [rect(36, 104, 156, 36), rect(36, 144, 226, 36)],
    1,
  );
  stop = tabNavigation(track);
  await flushFrames();

  expect(indicator.style.left).toBe("4px");
  expect(indicator.style.top).toBe("44px");
  expect(indicator.style.width).toBe("226px");
  expect(indicator.style.height).toBe("36px");
  expect(indicator.style.bottom).toBe("auto");
});
