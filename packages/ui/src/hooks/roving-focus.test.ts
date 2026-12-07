import { expect, test } from "vite-plus/test";
import { nextRovingIndex, rovingItemSelector, selectionAttribute } from "./roving-focus.ts";

test("tabs move with left and right arrows and wrap at both ends", () => {
  expect(nextRovingIndex("ArrowRight", 0, 3, "tab")).toBe(1);
  expect(nextRovingIndex("ArrowRight", 2, 3, "tab")).toBe(0);
  expect(nextRovingIndex("ArrowLeft", 0, 3, "tab")).toBe(2);
  expect(nextRovingIndex("Home", 2, 3, "tab")).toBe(0);
  expect(nextRovingIndex("End", 0, 3, "tab")).toBe(2);
});

test("tabs ignore vertical arrows and unrelated keys", () => {
  expect(nextRovingIndex("ArrowDown", 0, 3, "tab")).toBeNull();
  expect(nextRovingIndex("ArrowUp", 1, 3, "tab")).toBeNull();
  expect(nextRovingIndex("Enter", 1, 3, "tab")).toBeNull();
});

test("radio groups also move with up and down arrows", () => {
  expect(nextRovingIndex("ArrowDown", 0, 3, "radio")).toBe(1);
  expect(nextRovingIndex("ArrowUp", 0, 3, "radio")).toBe(2);
  expect(nextRovingIndex("ArrowRight", 2, 3, "radio")).toBe(0);
  expect(nextRovingIndex("ArrowLeft", 1, 3, "radio")).toBe(0);
});

test("does not move when focus is outside the group or the group is empty", () => {
  expect(nextRovingIndex("ArrowRight", -1, 3, "tab")).toBeNull();
  expect(nextRovingIndex("ArrowRight", 0, 0, "radio")).toBeNull();
});

test("tabs report selection with aria-selected and radios with aria-checked", () => {
  expect(selectionAttribute("tab")).toBe("aria-selected");
  expect(selectionAttribute("radio")).toBe("aria-checked");
});

test("the item selector matches both tabs and radios", () => {
  expect(rovingItemSelector).toMatch(/\[role="tab"\]/);
  expect(rovingItemSelector).toMatch(/\[role="radio"\]/);
});
