import { expect, test } from "vite-plus/test";
import { nextScrollState, topZone, type ScrollState } from "./sub-nav-scroll.ts";

const scrollThrough = (start: ScrollState, positions: ReadonlyArray<number>): ScrollState =>
  positions.reduce((state, y) => nextScrollState({ ...state, y }), start);

test("tucks the bar when the page scrolls down past the top zone", () => {
  expect(nextScrollState({ anchorY: 400, y: 460, tucked: false }).tucked).toBe(true);
});

test("shows the bar again when the page scrolls up", () => {
  expect(nextScrollState({ anchorY: 900, y: 860, tucked: true }).tucked).toBe(false);
});

test("always shows the bar near the top of the page", () => {
  expect(nextScrollState({ anchorY: topZone + 400, y: topZone - 5, tucked: true }).tucked).toBe(
    false,
  );
});

test("ignores small scroll jitter in both directions", () => {
  expect(nextScrollState({ anchorY: 400, y: 403, tucked: false })).toEqual({
    anchorY: 400,
    tucked: false,
  });
  expect(nextScrollState({ anchorY: 400, y: 397, tucked: true })).toEqual({
    anchorY: 400,
    tucked: true,
  });
});

test("adds up slow scrolling of a few pixels per frame", () => {
  expect(scrollThrough({ anchorY: 600, tucked: true }, [597, 594, 591, 588]).tucked).toBe(false);
  expect(scrollThrough({ anchorY: 400, tucked: false }, [403, 406, 409]).tucked).toBe(true);
});
