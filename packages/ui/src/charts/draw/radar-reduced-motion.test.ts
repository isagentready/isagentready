// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vite-plus/test";
import { mountComparisonRadarChart } from "./comparison-radar-chart.ts";
import { mountRadarChart } from "./radar-chart.ts";

// `prefersReducedMotion` keeps the first answer of `matchMedia` for the module.
// This file stubs `matchMedia` before a chart asks for the answer.
beforeAll(() => {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => {
    const list = new EventTarget();
    return Object.assign(list, {
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: (): void => undefined,
      removeListener: (): void => undefined,
    });
  });
});

afterAll(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  document.body.replaceChildren();
});

const container = (id: string, width: number): HTMLElement => {
  const element = document.createElement("div");
  element.id = id;
  Object.defineProperty(element, "clientWidth", { value: width });
  document.body.appendChild(element);
  return element;
};

const values = [85, 72, 60, 45, 90];
const data = values.map((value, index) => ({ axis: `Axis ${index}`, value }));

/** The centers of the vertex dots. Only a vertex dot ignores the pointer. */
const dotCenters = (element: HTMLElement): ReadonlyArray<readonly [number, number]> =>
  [...element.querySelectorAll('g > circle[pointer-events="none"]')].map(
    (dot) => [Number(dot.getAttribute("cx")), Number(dot.getAttribute("cy"))] as const,
  );

/** The corners of the value polygons. Each polygon path has only move and line commands. */
const polygonVertices = (element: HTMLElement): ReadonlyArray<readonly [number, number]> =>
  [...element.querySelectorAll("g > path")].flatMap((path) =>
    [...(path.getAttribute("d") ?? "").matchAll(/[ML](-?[\d.e-]+),(-?[\d.e-]+)/g)].map(
      (match) => [Number(match[1]), Number(match[2])] as const,
    ),
  );

/** Each dot has its center on a corner of a polygon. */
const expectDotsOnVertices = (element: HTMLElement, count: number): void => {
  const centers = dotCenters(element);
  const vertices = polygonVertices(element);
  expect(centers).toHaveLength(count);
  for (const [cx, cy] of centers) {
    const distance = Math.min(...vertices.map(([x, y]) => Math.hypot(cx - x, cy - y)));
    expect(distance).toBeLessThan(0.01);
  }
};

test("with reduced motion, the radar chart draws each vertex dot at its value", () => {
  const element = container("radar-reduced", 400);
  const stop = mountRadarChart(element, {
    data,
    color: "teal",
    height: 400,
    compact: false,
    showLabels: false,
    showValues: false,
    showWeights: false,
    showGrid: false,
    levels: 5,
    wl: null,
    wt: null,
    fillOpacity: 0.2,
    animate: true,
  });
  expectDotsOnVertices(element, values.length);
  stop();
});

test("with reduced motion, the comparison radar draws each vertex dot at its value", () => {
  const element = container("comparison-reduced", 450);
  const stop = mountComparisonRadarChart(element, {
    data1: data,
    data2: data.map((datum) => ({ ...datum, value: datum.value - 20 })),
    domain1: "example.com",
    domain2: "example.org",
    height: 420,
    showLabels: false,
    showValues: false,
    showWeights: false,
    showGrid: false,
    levels: 5,
    animate: true,
  });
  expectDotsOnVertices(element, values.length * 2);
  stop();
});
