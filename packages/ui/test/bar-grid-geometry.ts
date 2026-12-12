/**
 * Geometry helpers for the tests of the gap between the grid of a bar chart and each bar.
 * A grid dash next to a bar edge lowers the edge contrast below 3:1 (WCAG 1.4.11).
 */
import { expect } from "vite-plus/test";
import type { renderBarChart } from "../src/charts/draw/bar-chart.ts";

type Box = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};
type Part = { readonly y: number; readonly left: number; readonly right: number };

/** The space that the test asks for between a visible grid dash and a bar path. */
const gap = 2;
/** The chart is 400 px wide with a margin of 8 px on each side. */
const innerWidth = 384;

type Render = typeof renderBarChart;

export const chartWith = (
  values: ReadonlyArray<number>,
  animate: boolean,
  render: Render,
): HTMLElement => {
  const chart = document.createElement("div");
  chart.id = `bar-grid-${document.body.childElementCount}`;
  Object.defineProperty(chart, "clientWidth", { value: 400 });
  document.body.appendChild(chart);
  render(
    chart,
    {
      data: values.map((value, index) => ({ label: `L${index}`, value, active: index % 2 === 0 })),
      color: "violet",
      height: 260,
      showLabels: true,
      showValues: true,
      showGrid: true,
      animate,
      valueFormat: "number",
      barRadius: 4,
    },
    animate,
  );
  return chart;
};

/** The bounding box of the points of a path. The bar paths hold only absolute coordinates. */
const pathBox = (path: string): Box => {
  const numbers = path.match(/-?\d+(\.\d+)?(e-?\d+)?/g)?.map(Number) ?? [];
  const xs = numbers.filter((_, index) => index % 2 === 0);
  const ys = numbers.filter((_, index) => index % 2 === 1);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
};

const number = (element: Element, name: string): number =>
  Number(element.getAttribute(name) ?? "0");

/** The mask that an element or one of its ancestors uses, or null. */
const maskOf = (element: Element): Element | null => {
  const reference = element.closest("[mask]")?.getAttribute("mask") ?? "";
  const id = /^url\(#(.+)\)$/.exec(reference)?.[1];
  return id === undefined ? null : (element.ownerDocument.getElementById(id) ?? null);
};

/**
 * The areas that a mask hides: each black path, with half its stroke width around it.
 * The test treats each area as the bounding box, so it ignores the round corners.
 */
const hiddenAreas = (mask: Element | null): ReadonlyArray<Box> =>
  [...(mask?.querySelectorAll("path") ?? [])]
    .filter((path) => path.getAttribute("fill") === "black")
    .map((path) => {
      const box = pathBox(path.getAttribute("d") ?? "");
      const half = number(path, "stroke-width") / 2;
      return {
        left: box.left - half,
        right: box.right + half,
        top: box.top - half,
        bottom: box.bottom + half,
      };
    });

/** The visible parts of each grid line, after its mask. A grid line has a stroke of 1 px. */
export const visibleGrid = (chart: HTMLElement): ReadonlyArray<Part> =>
  [...chart.querySelectorAll(".grid-line")].flatMap((line) => {
    const y = number(line, "y1");
    expect(number(line, "y2")).toBe(y);
    const covering = hiddenAreas(maskOf(line))
      .filter((area) => area.top <= y - 0.5 && area.bottom >= y + 0.5)
      .toSorted((a, b) => a.left - b.left);
    const parts: Array<Part> = [];
    let start = Math.min(number(line, "x1"), number(line, "x2"));
    const end = Math.max(number(line, "x1"), number(line, "x2"));
    for (const area of covering) {
      if (area.left > start) {
        parts.push({ y, left: start, right: Math.min(area.left, end) });
      }
      start = Math.max(start, area.right);
    }
    if (end > start) {
      parts.push({ y, left: start, right: end });
    }
    return parts;
  });

export const bars = (chart: HTMLElement): ReadonlyArray<Box> =>
  [...chart.querySelectorAll(".bar")].map((bar) => pathBox(bar.getAttribute("d") ?? ""));

/** Each visible grid dash nearer than the gap to a bar path. */
export const touches = (chart: HTMLElement): ReadonlyArray<string> => {
  const boxes = bars(chart);
  expect(boxes.flatMap(Object.values).every(Number.isFinite)).toBe(true);
  return visibleGrid(chart).flatMap((part) =>
    boxes.flatMap((box, index) =>
      part.y >= box.top - gap &&
      part.y <= box.bottom + gap &&
      part.left < box.right + gap &&
      part.right > box.left - gap
        ? [`grid line at y ${part.y} touches bar ${index}`]
        : [],
    ),
  );
};

/** Each hole in a grid line that the gap around a bar does not explain. */
export const unexplainedHoles = (chart: HTMLElement): ReadonlyArray<string> => {
  const boxes = bars(chart);
  const grid = visibleGrid(chart);
  const slack = 4;
  return [...new Set(grid.map((part) => part.y))].flatMap((y) => {
    const row = grid.filter((part) => part.y === y).toSorted((a, b) => a.left - b.left);
    const edges = [0, ...row.flatMap((part) => [part.left, part.right]), innerWidth];
    return edges.flatMap((start, index) => {
      const end = edges[index + 1] ?? start;
      const explained = boxes.some(
        (box) =>
          y >= box.top - gap - slack &&
          y <= box.bottom + gap + slack &&
          start >= box.left - gap - slack &&
          end <= box.right + gap + slack,
      );
      return index % 2 === 0 && end - start > 0.5 && !explained
        ? [`grid line at y ${y} has a hole from ${start} to ${end}`]
        : [];
    });
  });
};
