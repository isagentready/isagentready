// @vitest-environment happy-dom
/**
 * Guards the chart palette:
 * 1. WCAG 1.4.11: each chart color has at least 3:1 contrast on each base surface and on the
 *    tooltip of the theme that the chart renders in. The score band tokens too.
 * 2. The light colors of a set stay apart for readers with a color vision deficiency.
 * 3. A chart draws again when a card changes its own `data-theme`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { renderToStaticMarkup } from "react-dom/server";
import { Card } from "../src/cards/card.tsx";
import { renderBarChart } from "../src/charts/draw/bar-chart.ts";
import { hostChart } from "../src/charts/draw/chart-host.ts";
import { mountComparisonRadarChart } from "../src/charts/draw/comparison-radar-chart.ts";
import { mountScoreGauge } from "../src/charts/draw/score-gauge.ts";
import { renderSegmentedBar } from "../src/charts/draw/segmented-bar.ts";
import {
  chartColorNames,
  colorSequence,
  getColor,
  getScoreBandColor,
  labelColorOn,
} from "../src/charts/draw/theme.ts";
import { showSimpleTooltip, showTooltip, tooltipSurfaces } from "../src/charts/draw/tooltip.ts";
import {
  colorVisionDeficiencies,
  compositeRgba,
  contrastRatio,
  extractBlock,
  extractCustomProp,
  oklabDistance,
  parseColorToLinearRgb,
  simulateDeficiency,
  type Rgb,
} from "./color-contrast.ts";

const sourceCss = readFileSync(path.join(import.meta.dirname, "../src/styles/app.css"), "utf8");

const themes = ["light", "dark"] as const;
type Theme = (typeof themes)[number];

const themeBlock = (theme: Theme): string =>
  extractBlock(sourceCss, new RegExp(`@plugin "daisyui\\/theme"\\s*\\{\\s*name:\\s*"${theme}"`));

const token = (theme: Theme, name: string): string =>
  extractCustomProp(themeBlock(theme), name) ?? "";

const baseSurfaces = (theme: Theme): ReadonlyArray<readonly [string, Rgb]> =>
  ["--color-base-100", "--color-base-200", "--color-base-300"].map((name) => [
    `${theme} ${name}`,
    parseColorToLinearRgb(token(theme, name)),
  ]);

/** A chart container inside an element with the `data-theme` of the theme. */
const chartIn = (theme: string): HTMLElement => {
  const root = document.createElement("div");
  root.setAttribute("data-theme", theme);
  const chart = document.createElement("div");
  root.appendChild(chart);
  document.body.appendChild(root);
  return chart;
};

/** The ratios below 3:1 of each color against each surface. An rgba color lies over the surface. */
const lowContrast = (
  colors: ReadonlyArray<readonly [string, string]>,
  surfaces: ReadonlyArray<readonly [string, Rgb]>,
): ReadonlyArray<string> =>
  colors.flatMap(([name, color]) =>
    surfaces.flatMap(([label, surface]) => {
      const paint = color.startsWith("rgba(")
        ? compositeRgba(color, surface)
        : parseColorToLinearRgb(color);
      const ratio = contrastRatio(paint, surface);
      return ratio >= 3 ? [] : [`${name} on ${label}: ${ratio.toFixed(2)}:1`];
    }),
  );

const allColors = (chart: Element): ReadonlyArray<readonly [string, string]> =>
  [...chartColorNames, ...colorSequence].map((name) => [name, getColor(name, chart)]);

/** A CSS token of the theme. A token outside the theme blocks has one value for both themes. */
const themedToken = (theme: Theme, name: string): string =>
  extractCustomProp(themeBlock(theme), name) ?? extractCustomProp(sourceCss, name) ?? "";

const categoryTokens = [
  "--color-cat-discovery",
  "--color-cat-search",
  "--color-cat-protocols",
  "--color-cat-semantics",
  "--color-cat-security",
  "--color-cat-training",
];

/** The fills of the colored cards that hold light charts. */
const cardFills = ["coral", "teal", "cyan", "gold"] as const;

/** A chart container with a width and an id, because happy-dom does no layout. */
const sizedChartIn = (theme: string, id: string): HTMLElement => {
  const chart = chartIn(theme);
  chart.id = id;
  Object.defineProperty(chart, "clientWidth", { value: 400 });
  return chart;
};

/** The solid paint values of the attribute on the elements, without gradients and `none`. */
const paints = (
  elements: Iterable<Element>,
  attribute: string,
): ReadonlyArray<readonly [string, string]> =>
  [...elements].flatMap((element) => {
    const value = element.getAttribute(attribute) ?? "none";
    return value === "none" || value.startsWith("url(")
      ? []
      : [[`${element.tagName.toLowerCase()} ${attribute}`, value] as const];
  });

/** An opaque hex color with an opacity, as an rgba color. */
const withOpacity = (hex: string, opacity: number): string => {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${opacity})`;
};

/** The stops of the gradient that a `url(#id)` paint names, as rgba colors. */
const gradientStops = (root: Element, paint: string): ReadonlyArray<readonly [string, string]> => {
  const id = /^url\(#(.+)\)$/.exec(paint)?.[1] ?? "";
  const gradient = [...root.querySelectorAll("linearGradient")].find((node) => node.id === id);
  return [...(gradient?.querySelectorAll("stop") ?? [])].map((stop) => [
    `gradient stop ${stop.getAttribute("offset") ?? ""}`,
    withOpacity(
      stop.getAttribute("stop-color") ?? "",
      Number(stop.getAttribute("stop-opacity") ?? "1"),
    ),
  ]);
};

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-theme");
});

describe("chart palette contrast", () => {
  for (const theme of themes) {
    it(`gives each chart color at least 3:1 on the ${theme} surfaces`, () => {
      const surfaces = baseSurfaces(theme);
      expect(surfaces.every(([, value]) => value.every(Number.isFinite))).toBe(true);
      expect(lowContrast(allColors(chartIn(theme)), surfaces)).toEqual([]);
    });

    it(`gives each chart color at least 3:1 on the ${theme} tooltip`, () => {
      const background = tooltipSurfaces[theme]?.["background"] ?? "";
      const surfaces = baseSurfaces(theme).map(([label, value]): readonly [string, Rgb] => [
        `${theme} tooltip over ${label}`,
        compositeRgba(background, value),
      ]);
      expect(surfaces.every(([, value]) => value.every(Number.isFinite))).toBe(true);
      expect(lowContrast(allColors(chartIn(theme)), surfaces)).toEqual([]);
    });

    it(`gives the tooltip labels at least 4.5:1 on the ${theme} tooltip`, () => {
      const surface = tooltipSurfaces[theme] ?? {};
      const muted = parseColorToLinearRgb(surface["--tooltip-muted"] ?? "");
      const low = baseSurfaces(theme).flatMap(([label, value]) => {
        const ratio = contrastRatio(muted, compositeRgba(surface["background"] ?? "", value));
        return ratio >= 4.5 ? [] : [`tooltip label over ${label}: ${ratio.toFixed(2)}:1`];
      });
      expect(low).toEqual([]);
      const chart = chartIn(theme);
      showTooltip(chart, 0, 0, [{ color: getColor("teal", chart), label: "Series", value: "1" }]);
      const rowLabel = [...chart.querySelectorAll("span")].find(
        (span) => span.textContent === "Series",
      );
      showSimpleTooltip(chart, 0, 0, "Label", 1);
      const simpleLabel = [...chart.querySelectorAll("div")].find(
        (div) => div.textContent === "Label",
      );
      for (const element of [rowLabel, simpleLabel]) {
        expect(element?.style.getPropertyValue("color")).toBe("var(--tooltip-muted)");
        expect(element?.style.getPropertyValue("opacity")).toBe("");
      }
    });

    it(`gives each category token at least 3:1 on the ${theme} surfaces`, () => {
      const tokens = categoryTokens.map((name): readonly [string, string] => [
        name,
        themedToken(theme, name),
      ]);
      expect(tokens.every(([, value]) => value !== "")).toBe(true);
      expect(lowContrast(tokens, baseSurfaces(theme))).toEqual([]);
    });

    it(`gives both comparison radar series at least 3:1 on the ${theme} surfaces`, () => {
      const chart = sizedChartIn(theme, `radar-${theme}`);
      const data = [
        { axis: "A", value: 80 },
        { axis: "B", value: 60 },
        { axis: "C", value: 40 },
      ];
      const stop = mountComparisonRadarChart(chart, {
        data1: data,
        data2: data.map((datum) => ({ ...datum, value: datum.value - 20 })),
        domain1: "a.example",
        domain2: "b.example",
        height: 320,
        showLabels: true,
        showValues: true,
        showWeights: false,
        showGrid: true,
        levels: 5,
        animate: false,
      });
      const series = [
        ...paints(chart.querySelectorAll('path[stroke-width="2.5"]'), "stroke"),
        ...paints(chart.querySelectorAll('circle[r="5"]'), "fill"),
      ];
      // Where an outline crosses the fill of the other site, its halo is the adjacent color.
      const outlines = [...chart.querySelectorAll('path[stroke-width="2.5"]')];
      const halos = outlines.map((outline): readonly [string, Rgb] => {
        const halo = outline.previousElementSibling;
        const ok =
          halo?.hasAttribute("data-halo") === true &&
          halo.getAttribute("d") === outline.getAttribute("d") &&
          Number(halo.getAttribute("stroke-width")) > 2.5;
        return [
          "halo",
          ok ? parseColorToLinearRgb(halo?.getAttribute("stroke") ?? "") : [Number.NaN, 0, 0],
        ];
      });
      stop();
      expect(outlines).toHaveLength(2);
      // Each outline has a solid stroke. A missing stroke must not pass as "no low contrast".
      expect(paints(outlines, "stroke")).toHaveLength(2);
      outlines.forEach((outline, index) => {
        const halo = halos[index];
        expect(halo === undefined ? [] : lowContrast(paints([outline], "stroke"), [halo])).toEqual(
          [],
        );
      });
      expect(new Set(series.map(([, color]) => color)).size).toBeGreaterThanOrEqual(2);
      expect(lowContrast(series, baseSurfaces(theme))).toEqual([]);
    });

    it(`gives the comparison radar values at least 4.5:1 on the ${theme} surfaces`, () => {
      const chart = sizedChartIn(theme, `radar-values-${theme}`);
      const data = [
        { axis: "A", value: 80 },
        { axis: "B", value: 60 },
        { axis: "C", value: 40 },
      ];
      const stop = mountComparisonRadarChart(chart, {
        data1: data,
        data2: data.map((datum) => ({ ...datum, value: datum.value - 20 })),
        domain1: "a.example",
        domain2: "b.example",
        height: 320,
        showLabels: true,
        showValues: true,
        showWeights: false,
        showGrid: false,
        levels: 5,
        animate: false,
      });
      // Each piece of value text, with the fill that the text inherits from its parent.
      const values = [...chart.querySelectorAll("tspan")]
        .filter((tspan) => /\d/.test(tspan.textContent))
        .map((tspan): readonly [string, string] => [
          `value ${tspan.textContent}`,
          tspan.getAttribute("fill") ?? tspan.parentElement?.getAttribute("fill") ?? "none",
        ]);
      stop();
      expect(values).toHaveLength(data.length * 2);
      const low = values.flatMap(([name, color]) =>
        baseSurfaces(theme).flatMap(([label, surface]) => {
          const paint = color.startsWith("rgba(")
            ? compositeRgba(color, surface)
            : parseColorToLinearRgb(color);
          const ratio = contrastRatio(paint, surface);
          return ratio >= 4.5 ? [] : [`${name} on ${label}: ${ratio.toFixed(2)}:1`];
        }),
      );
      expect(low).toEqual([]);
    });

    it(`grows each radar halo with its outline in the ${theme} theme`, () => {
      const chart = sizedChartIn(theme, `radar-grow-${theme}`);
      const data = [
        { axis: "A", value: 80 },
        { axis: "B", value: 60 },
        { axis: "C", value: 40 },
      ];
      const stop = mountComparisonRadarChart(chart, {
        data1: data,
        data2: data.map((datum) => ({ ...datum, value: datum.value - 20 })),
        domain1: "a.example",
        domain2: "b.example",
        height: 320,
        showLabels: false,
        showValues: false,
        showWeights: false,
        showGrid: false,
        levels: 5,
        animate: true,
      });
      const outlines = [...chart.querySelectorAll('path[stroke-width="2.5"]')];
      const shapes = outlines.map((outline) => [
        outline.getAttribute("d"),
        outline.previousElementSibling?.getAttribute("d"),
      ]);
      stop();
      expect(outlines).toHaveLength(2);
      for (const [outline, halo] of shapes) {
        expect(halo).toBe(outline);
      }
    });

    it(`gives each bar at least 3:1 on the ${theme} surfaces`, () => {
      const chart = sizedChartIn(theme, `bars-${theme}`);
      renderBarChart(
        chart,
        {
          data: [
            { label: "A", value: 3, active: true },
            { label: "B", value: 5 },
            { label: "C", value: 2 },
          ],
          color: "teal",
          height: 200,
          showLabels: true,
          showValues: true,
          showGrid: true,
          animate: false,
          valueFormat: "number",
          barRadius: 4,
        },
        false,
      );
      const bars = chart.querySelectorAll(".bar");
      expect(bars).toHaveLength(3);
      const [active, ...inactive] = [...bars];
      // The active bar: each stop of its gradient, with its opacity, over the surface.
      const stops = gradientStops(chart, active?.getAttribute("fill") ?? "");
      expect(stops.length).toBeGreaterThanOrEqual(2);
      expect(lowContrast(stops, baseSurfaces(theme))).toEqual([]);
      // The inactive bars: the outline.
      const outlines = paints(inactive, "stroke");
      expect(outlines).toHaveLength(2);
      expect(lowContrast(outlines, baseSurfaces(theme))).toEqual([]);
    });

    it(`keeps each grid dash away from each bar edge in the ${theme} theme`, () => {
      // A grid dash next to a bar edge lowers the edge contrast below 3:1 (WCAG 1.4.11).
      // So each grid line stops at a gap around each bar that it crosses.
      const chart = sizedChartIn(theme, `bar-grid-${theme}`);
      renderBarChart(
        chart,
        {
          data: [1, 4, 10, 7, 10].map((value, index) => ({
            label: `L${index}`,
            value,
            active: index % 2 === 0,
          })),
          color: "violet",
          height: 260,
          showLabels: true,
          showValues: true,
          showGrid: true,
          animate: false,
          valueFormat: "number",
          barRadius: 4,
        },
        false,
      );
      const boxes = [...chart.querySelectorAll(".bar")].map((bar) => {
        const numbers = (bar.getAttribute("d") ?? "").match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
        const xs = numbers.filter((_, index) => index % 2 === 0);
        const ys = numbers.filter((_, index) => index % 2 === 1);
        return {
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        };
      });
      expect(boxes).toHaveLength(5);
      const lines = [...chart.querySelectorAll("line[stroke-dasharray]")];
      expect(lines.length).toBeGreaterThan(0);
      // SVG gives a missing coordinate the value 0.
      const segments = lines.map((line) => {
        const [x1 = 0, x2 = 0, y = 0, y2 = 0] = ["x1", "x2", "y1", "y2"].map((name) =>
          Number(line.getAttribute(name) ?? "0"),
        );
        return { left: Math.min(x1, x2), right: Math.max(x1, x2), y, y2 };
      });
      expect(segments.flatMap(Object.values).every(Number.isFinite)).toBe(true);
      // Each grid line is horizontal.
      expect(segments.filter((segment) => segment.y2 !== segment.y)).toEqual([]);
      // The scale runs from 0 to 12 with a tick at each 2, so the grid has 7 rows.
      expect(new Set(segments.map((segment) => segment.y)).size).toBe(7);
      // The gap holds the half stroke width of a grid line and of the outline of a bar.
      const gap = 2;
      const crosses = (y: number, box: (typeof boxes)[number]): boolean =>
        y >= box.top - gap && y <= box.bottom + gap;
      const touches = segments.flatMap((segment) =>
        boxes.flatMap((box, index) =>
          crosses(segment.y, box) &&
          segment.left < box.right + gap &&
          segment.right > box.left - gap
            ? [`grid line at y ${segment.y} touches bar ${index}`]
            : [],
        ),
      );
      expect(touches).toEqual([]);
      // Each hole in a grid line is the gap around one bar that the line crosses. The chart is
      // 400 px wide with a margin of 8 px on each side.
      const innerWidth = 384;
      const slack = 4;
      const holes = [...new Set(segments.map((segment) => segment.y))].flatMap((y) => {
        const row = segments
          .filter((segment) => segment.y === y)
          .toSorted((a, b) => a.left - b.left);
        const edges = [0, ...row.flatMap((segment) => [segment.left, segment.right]), innerWidth];
        return edges.flatMap((start, index) => {
          const end = edges[index + 1] ?? start;
          const explained = boxes.some(
            (box) =>
              crosses(y, box) && start >= box.left - gap - slack && end <= box.right + gap + slack,
          );
          return index % 2 === 0 && end - start > 0.5 && !explained
            ? [`grid line at y ${y} has a hole from ${start} to ${end}`]
            : [];
        });
      });
      expect(holes).toEqual([]);
    });

    for (const color of chartColorNames) {
      it(`gives the active ${color} bar at least 3:1 on its glow in the ${theme} theme`, () => {
        const chart = sizedChartIn(theme, `active-bar-${color}-${theme}`);
        renderBarChart(
          chart,
          {
            data: [{ label: "A", value: 3, active: true }],
            color,
            height: 200,
            showLabels: false,
            showValues: false,
            showGrid: false,
            animate: false,
            valueFormat: "number",
            barRadius: 4,
          },
          false,
        );
        const stops = gradientStops(chart, chart.querySelector(".bar")?.getAttribute("fill") ?? "");
        expect(stops.length).toBeGreaterThanOrEqual(2);
        // A Gaussian blur of a straight edge has half its alpha at the edge, and less farther out.
        // So the glow next to the bar has at most half the flood opacity.
        // A theme without a glow has no flood, and only the surfaces count.
        const flood = chart.querySelector("feFlood");
        const glow =
          flood === null
            ? null
            : withOpacity(
                flood.getAttribute("flood-color") ?? "",
                Number(flood.getAttribute("flood-opacity") ?? "1") / 2,
              );
        const surfaces = baseSurfaces(theme).flatMap(([label, value]) =>
          glow === null
            ? [[label, value] as const]
            : [
                [label, value] as const,
                [`glow over ${label}`, compositeRgba(glow, value)] as const,
              ],
        );
        expect(lowContrast(stops, surfaces)).toEqual([]);
      });
    }

    it(`gives each segment value at least 4.5:1 on its segment in the ${theme} theme`, () => {
      const chart = chartIn(theme);
      chart.id = `segments-${theme}`;
      // A wide chart, so that each segment is wide enough for its value.
      Object.defineProperty(chart, "clientWidth", { value: 1600 });
      const names = [...chartColorNames, ...colorSequence];
      renderSegmentedBar(
        chart,
        {
          segments: names.map((name) => ({ label: name, value: 1, color: name })),
          height: 32,
          showLabels: false,
          showValues: true,
          showPercent: false,
          animate: false,
          barRadius: 8,
          gap: 0,
        },
        false,
      );
      const segments = [...chart.querySelectorAll(".segment")];
      const values = [...chart.querySelectorAll(".seg-value")];
      expect(values).toHaveLength(names.length);
      const low = values.flatMap((value, index) => {
        const fill = parseColorToLinearRgb(segments[index]?.getAttribute("fill") ?? "");
        const raw = value.getAttribute("fill") ?? "";
        const paint = raw.startsWith("rgba(")
          ? compositeRgba(raw, fill)
          : parseColorToLinearRgb(raw);
        const ratio = contrastRatio(paint, fill);
        return ratio >= 4.5 ? [] : [`${names[index] ?? ""}: ${ratio.toFixed(2)}:1`];
      });
      expect(low).toEqual([]);
    });

    it(`keeps each segment opaque on hover in the ${theme} theme, so its value keeps 4.5:1`, async () => {
      const chart = chartIn(theme);
      chart.id = `segments-hover-${theme}`;
      Object.defineProperty(chart, "clientWidth", { value: 400 });
      renderSegmentedBar(
        chart,
        {
          segments: colorSequence.map((name) => ({ label: name, value: 1, color: name })),
          height: 32,
          showLabels: false,
          showValues: true,
          showPercent: true,
          animate: false,
          barRadius: 8,
          gap: 0,
        },
        false,
      );
      const segments = [...chart.querySelectorAll(".segment")];
      expect(segments).toHaveLength(colorSequence.length);
      for (const segment of segments) {
        segment.dispatchEvent(new MouseEvent("mouseenter"));
      }
      // The hover transition takes 150 ms.
      await new Promise((resolve) => setTimeout(resolve, 300));
      // A segment with less opacity mixes with the track, and its value loses contrast.
      expect(segments.map((segment) => segment.getAttribute("opacity") ?? "1")).toEqual(
        segments.map(() => "1"),
      );
    });

    it(`gives each score band token at least 3:1 on the ${theme} surfaces`, () => {
      const bands = ["--color-success", "--color-warning", "--color-error"].map(
        (name): readonly [string, string] => [name, token(theme, name)],
      );
      expect(bands.every(([, value]) => value !== "")).toBe(true);
      expect(lowContrast(bands, baseSurfaces(theme))).toEqual([]);
    });
  }

  for (const fill of cardFills) {
    it(`gives each chart color at least 3:1 on the ${fill} card`, () => {
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(<Card variant={fill}>{""}</Card>);
      document.body.appendChild(host);
      const placed = document.createElement("div");
      host.firstElementChild?.appendChild(placed);
      expect(placed.parentElement).not.toBeNull();
      const surface: ReadonlyArray<readonly [string, Rgb]> = [
        [
          `${fill} card`,
          parseColorToLinearRgb(extractCustomProp(sourceCss, `--color-card-${fill}`) ?? ""),
        ],
      ];
      const colors = [
        ...allColors(placed),
        ...["green", "orange", "red"].map((band): readonly [string, string] => [
          band,
          getScoreBandColor(band, placed) ?? "",
        ]),
      ];
      expect(lowContrast(colors, surface)).toEqual([]);
    });

    const gaugeCases = [
      { name: "a named track", color: "auto", trackColor: "gold" },
      { name: "an explicit track", color: "#FFFFFF", trackColor: "#1A1D23" },
    ];
    for (const gauge of gaugeCases) {
      it(`keeps the gauge value apart from ${gauge.name} on the ${fill} card`, () => {
        const host = document.createElement("div");
        host.innerHTML = renderToStaticMarkup(<Card variant={fill}>{""}</Card>);
        document.body.appendChild(host);
        const chart = document.createElement("div");
        chart.id = `gauge-${fill}`;
        Object.defineProperty(chart, "clientWidth", { value: 160 });
        host.firstElementChild?.appendChild(chart);
        const stop = mountScoreGauge(chart, {
          value: 50,
          max: 100,
          grade: "C",
          band: "orange",
          size: "md",
          color: gauge.color,
          label: "Score",
          showValue: true,
          showGrade: true,
          animate: false,
          trackColor: gauge.trackColor,
        });
        const [track, value] = [...chart.querySelectorAll("path")].map(
          (path) => path.getAttribute("fill") ?? "",
        );
        stop();
        const cardFill = parseColorToLinearRgb(
          extractCustomProp(sourceCss, `--color-card-${fill}`) ?? "",
        );
        const trackPaint = (track ?? "").startsWith("rgba(")
          ? compositeRgba(track ?? "", cardFill)
          : parseColorToLinearRgb(track ?? "");
        expect(lowContrast([["value", value ?? ""]], [["track", trackPaint]])).toEqual([]);
      });
    }
  }

  it("keeps the light colors of each set apart for each color vision deficiency", () => {
    const chart = chartIn("light");
    const sets: Readonly<Record<string, ReadonlyArray<string>>> = {
      sequence: colorSequence,
      categories: ["discovery", "search", "protocols", "semantics", "security"],
      scores: ["green", "orange", "red"],
    };
    const close: Array<string> = [];
    for (const [setName, names] of Object.entries(sets)) {
      for (const [deficiency, matrix] of Object.entries(colorVisionDeficiencies)) {
        const seen = names.map((name) =>
          simulateDeficiency(parseColorToLinearRgb(getColor(name, chart)), matrix),
        );
        names.forEach((first, i) => {
          names.slice(i + 1).forEach((second, offset) => {
            const [a, b] = [seen[i], seen[i + 1 + offset]];
            const distance = a === undefined || b === undefined ? 0 : oklabDistance(a, b);
            if (distance < 0.06) {
              close.push(`${setName} ${first}/${second} (${deficiency}): ${distance.toFixed(3)}`);
            }
          });
        });
      }
    }
    expect(close).toEqual([]);
  });

  it("uses the theme of the nearest data-theme element", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    expect(getColor("teal", chartIn("light"))).not.toBe(getColor("teal", chartIn("dark")));
  });

  it("picks a readable value label for an rgb() fill", () => {
    expect(labelColorOn("rgb(255, 255, 255)")).toBe(labelColorOn("#FFFFFF"));
    expect(labelColorOn("rgb(45 212 168)")).toBe(labelColorOn("#2DD4A8"));
    expect(labelColorOn("rgb(26, 29, 35)")).toBe("#FFFFFF");
  });

  it("picks a readable value label for an rgb() fill in percent or alpha form", () => {
    const onWhite = labelColorOn("#FFFFFF");
    expect(labelColorOn("rgb(100% 100% 100%)")).toBe(onWhite);
    expect(labelColorOn("rgb(100%, 100%, 100%)")).toBe(onWhite);
    expect(labelColorOn("rgb(255 255 255 / 1)")).toBe(onWhite);
    expect(labelColorOn("rgb(255 255 255 / 100%)")).toBe(onWhite);
    expect(labelColorOn("rgba(255, 255, 255, 1)")).toBe(onWhite);
    expect(labelColorOn("RGB(17.6% 83.1% 65.9%)")).toBe(labelColorOn("#2DD4A8"));
  });

  it("keeps a white label on a translucent fill", () => {
    // The track, the card and the glow below a translucent segment are not known here.
    // White is the label of main for such a fill.
    for (const fill of [
      "rgb(0 0 0 / 5%)",
      "rgb(400% 400% 400% / 15%)",
      "rgba(255, 255, 255, 0.5)",
      "#FFFFFF80",
    ]) {
      expect(labelColorOn(fill)).toBe("#FFFFFF");
    }
  });

  it("gives a translucent segment a white value label", () => {
    const chart = chartIn("light");
    chart.id = "segments-translucent";
    Object.defineProperty(chart, "clientWidth", { value: 400 });
    renderSegmentedBar(
      chart,
      {
        segments: [{ label: "translucent", value: 1, color: "rgb(0 0 0 / 43%)" }],
        height: 32,
        showLabels: false,
        showValues: true,
        showPercent: false,
        animate: false,
        barRadius: 8,
        gap: 0,
      },
      false,
    );
    expect(chart.querySelector(".seg-value")?.getAttribute("fill")).toBe("#FFFFFF");
  });

  it("rounds a percentage channel to 8 bits, as the browser paints it", () => {
    // 46.5% of 255 is 118.6. The browser paints 119 (#777777), where white has 4.48:1.
    expect(labelColorOn("rgb(46.5% 46.5% 46.5%)")).toBe(labelColorOn("#777777"));
    expect(labelColorOn("#777777")).not.toBe("#FFFFFF");
  });

  it("reads a fill with a long run of whitespace in linear time", () => {
    // A trim with a regular expression backtracks on each start position of the run.
    const fill = `rgb(${"\t".repeat(100_000)}x)`;
    const start = performance.now();
    expect(labelColorOn(fill)).toBe("#FFFFFF");
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("keeps a white label for an rgb() value that it cannot read", () => {
    for (const fill of [
      "rgb(255 255)",
      "rgb(a b c)",
      "rgb(1, 2, 3 / 0.5)",
      "rgb(1 2 3 4 5)",
      // The space form needs a slash before the alpha value. A browser rejects this fill.
      "rgb(255 255 255 1)",
      // The comma form needs one unit for all channels. A browser rejects a mix.
      "rgb(100%, 255, 255)",
      // A CSS number has no trailing decimal point.
      "rgb(255. 255. 255.)",
      // CSS whitespace has no no-break space. A browser rejects this fill.
      "rgb(255\u00a0255\u00a0255)",
      "rgb(255,\u00a0255,\u00a0255)",
      // A system color depends on the page. A detached canvas resolves it to another color.
      "Canvas",
      "currentColor",
    ]) {
      expect(labelColorOn(fill)).toBe("#FFFFFF");
    }
  });

  it("gives a white segment in percent form a dark value label", () => {
    const chart = chartIn("dark");
    chart.id = "segments-percent-white";
    Object.defineProperty(chart, "clientWidth", { value: 400 });
    const fills = ["rgb(100% 100% 100%)", "rgb(255 255 255 / 1)"];
    renderSegmentedBar(
      chart,
      {
        segments: fills.map((color) => ({ label: color, value: 1, color })),
        height: 32,
        showLabels: false,
        showValues: true,
        showPercent: false,
        animate: false,
        barRadius: 8,
        gap: 0,
      },
      false,
    );
    const values = [...chart.querySelectorAll(".seg-value")].map((value) =>
      value.getAttribute("fill"),
    );
    expect(values).toHaveLength(fills.length);
    expect(values).not.toContain("#FFFFFF");
  });

  it("passes a value that is not a color name through unchanged", () => {
    expect(getColor("#123456", chartIn("light"))).toBe("#123456");
  });

  it("draws the chart again when a card changes its own data-theme", async () => {
    const chart = chartIn("light");
    const colors: Array<string> = [];
    const stop = hostChart(chart, null, (element) => {
      colors.push(getColor("teal", element));
    });
    chart.parentElement?.setAttribute("data-theme", "dark");
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop();
    expect(colors).toEqual([getColor("teal", chartIn("light")), getColor("teal", chartIn("dark"))]);
  });

  it("does not draw the chart again when another card changes its data-theme", async () => {
    const chart = chartIn("light");
    const sibling = chartIn("light");
    let renders = 0;
    const stop = hostChart(chart, null, () => {
      renders += 1;
    });
    sibling.parentElement?.setAttribute("data-theme", "dark");
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop();
    expect(renders).toBe(1);
  });
});
