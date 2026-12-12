/**
 * Checks in Chromium that the value label of a segmented bar is readable on the pixel below it
 * (WCAG 1.4.3), at rest and on hover. A translucent segment shows the card, the track and its
 * glow through it, so only the painted pixel tells the real color below the label. A label has
 * 4.5:1 on that pixel, or an outline with 4.5:1 to the label.
 */
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Browser, type Page } from "playwright";
import { PNG } from "pngjs";
import { build } from "vite-plus";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { siteStylesheetEntry } from "./build-css.ts";

const renderer = path.join(import.meta.dirname, "../src/charts/draw/segmented-bar.ts");
const cache = path.join(import.meta.dirname, "../node_modules/.cache");
await mkdir(cache, { recursive: true });
const root = await mkdtemp(path.join(cache, "segmented-bar-label-"));

/** The made-up origin of the test page. The test serves each file of the build from `root`. */
const origin = "http://segments.test";

let browser: Browser | null = null;
let stylesheet = "";

beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: "silent",
    plugins: [tailwindcss()],
    build: { outDir: root, emptyOutDir: true, rollupOptions: { input: siteStylesheetEntry } },
  });
  await build({
    configFile: false,
    logLevel: "silent",
    build: {
      outDir: root,
      emptyOutDir: false,
      lib: { entry: renderer, formats: ["iife"], name: "segments", fileName: () => "segments.js" },
    },
  });
  const assets = await readdir(path.join(root, "assets"));
  stylesheet = assets.find((file) => file.endsWith(".css")) ?? "";
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
});

/**
 * A card below a chart: its `data-theme`, its classes and its inline style. An `open` card holds
 * the chart in its shadow root. A `slot` card has a shadow root with a black wrapper around a slot,
 * and the chart goes into that slot.
 */
type Surface = {
  readonly name: string;
  readonly theme: string;
  readonly classes: string;
  readonly style: string;
  readonly shadow: "none" | "open" | "slot";
};

const surface = (name: string, values: Partial<Omit<Surface, "name">>): Surface => ({
  name,
  theme: "light",
  classes: "",
  style: "",
  shadow: "none",
  ...values,
});

const themeSurfaces: ReadonlyArray<Surface> = [
  surface("light base-100", { classes: "bg-base-100" }),
  surface("light base-200", { classes: "bg-base-200" }),
  surface("dark base-100", { theme: "dark", classes: "bg-base-100" }),
  surface("dark base-200", { theme: "dark", classes: "bg-base-200" }),
];

const plainSurfaces: ReadonlyArray<Surface> = [
  surface("white", { style: "background-color: white" }),
  surface("black shadow host", { style: "background-color: black", shadow: "open" }),
  surface("white host with a black slot wrapper", {
    style: "background-color: white",
    shadow: "slot",
  }),
  surface("white with white text", {
    style: "background-color: white; color: white; --segment: white",
  }),
  // A style rule on the segment rect makes `currentColor` and `var(--segment)` black there.
  surface("white with white text and black segments", {
    classes: "black-segments",
    style: "background-color: white; color: white; --segment: white",
  }),
];

/** Fills that a caller can pass: translucent, opaque in another format, CSS context, named. */
const fills = [
  "rgb(0 0 0 / 43%)",
  "rgb(0 0 0 / 5%)",
  "rgb(255 255 255 / 50%)",
  "rgb(255 255 255 / 15%)",
  "rgba(45, 212, 168, 0.4)",
  "rgb(25 25 25 / 48%)",
  "rgb(8 70 20 / 61%)",
  "oklch(0.9 0.05 90)",
  "oklch(0.3 0.05 270 / 60%)",
  "none",
  "var(--segment)",
  "currentColor",
  "teal",
  "violet",
  "security",
];

/** Translucent fills from a fixed seed, so each run draws the same colors. */
const seededFills = (count: number): ReadonlyArray<string> => {
  let seed = 7;
  const next = (limit: number): number => {
    seed = (seed * 16_807) % 2_147_483_647;
    return Math.floor((seed / 2_147_483_647) * limit);
  };
  return Array.from(
    { length: count },
    () => `rgb(${next(256)} ${next(256)} ${next(256)} / ${next(101)}%)`,
  );
};

/**
 * The color of a background image below a translucent segment is not known, so the label of such
 * a segment is white with a black outline.
 */
const gradients = [
  surface("black gradient", { style: "background-image: linear-gradient(black, black)" }),
  surface("white gradient", { style: "background-image: linear-gradient(white, white)" }),
];
const gradientFills = [
  "rgb(0 0 0 / 5%)",
  "rgb(0 0 0 / 43%)",
  "rgb(255 255 255 / 50%)",
  "oklch(0.9 0.05 90)",
  "teal",
];

type Case = { readonly surface: Surface; readonly fill: string };

const cases: ReadonlyArray<Case> = [
  ...[...themeSurfaces, ...plainSurfaces].flatMap((card) =>
    fills.map((fill) => ({ surface: card, fill })),
  ),
  ...gradients.flatMap((card) => gradientFills.map((fill) => ({ surface: card, fill }))),
  ...[themeSurfaces[0], themeSurfaces[2], plainSurfaces[0]].flatMap((card) =>
    card === undefined ? [] : seededFills(100).map((fill) => ({ surface: card, fill })),
  ),
];

const columns = 10;
const cellWidth = 100;
const cellHeight = 48;

/** Opens a page with one card and one chart for each case, each card at a fixed place. */
const openPage = async (): Promise<Page> => {
  const current = browser ?? (await chromium.launch());
  browser = current;
  const rows = Math.ceil(cases.length / columns);
  const page = await current.newPage({
    viewport: { width: columns * cellWidth, height: (rows + 1) * cellHeight },
  });
  const html = `<!doctype html><html data-theme="light"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/assets/${stylesheet}">
      <style>.black-segments .segment { color: black; --segment: black; }</style>
      </head><body style="margin: 0">
      <script src="/segments.js"></script></body></html>`;
  await page.route(`${origin}/**`, async (route) => {
    const file = new URL(route.request().url()).pathname;
    await (file === "/"
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: html })
      : route.fulfill({ path: path.join(root, file) }));
  });
  await page.goto(`${origin}/`);
  // The first row stays empty. The pointer rests there, so no segment starts in the hover state.
  await page.mouse.move(columns * cellWidth - 1, 1);
  await page.evaluate(
    ({ all, size }) => {
      for (const [index, { surface: card, fill }] of all.entries()) {
        const host = document.createElement("div");
        host.setAttribute("data-theme", card.theme);
        host.className = card.classes;
        host.style.cssText = `position: absolute; overflow: hidden; left: ${
          (index % size.columns) * size.width
        }px; top: ${(Math.floor(index / size.columns) + 1) * size.height}px; width: ${
          size.width
        }px; height: ${size.height - 8}px; ${card.style}`;
        document.body.appendChild(host);
        const chart = document.createElement("div");
        chart.className = "chart";
        chart.style.width = "90px";
        if (card.shadow === "slot") {
          host.attachShadow({ mode: "open" }).innerHTML =
            '<div style="background: black; height: 100%"><slot></slot></div>';
        }
        (card.shadow === "open" ? host.attachShadow({ mode: "open" }) : host).appendChild(chart);
        Reflect.get(window, "segments").renderSegmentedBar(
          chart,
          {
            segments: [{ label: "segment", value: 1, color: fill }],
            height: 32,
            showLabels: false,
            showValues: true,
            showPercent: false,
            animate: false,
            barRadius: 0,
            gap: 0,
          },
          false,
        );
        Reflect.set(window, `chart${index}`, chart);
      }
    },
    { all: cases, size: { columns, width: cellWidth, height: cellHeight } },
  );
  return page;
};

/** The label paint of a chart and the place of its label, with the label hidden. */
type Probe = {
  readonly fill: string;
  readonly halo: string | null;
  /** True when the outline paints below the text with a width of 2 px or more. */
  readonly outlined: boolean;
  readonly filter: string;
  readonly x: number;
  readonly y: number;
};

/** The DOM event of each state, or null for the state after the first draw. */
const stateEvents = { rest: null, hover: "mouseenter", leave: "mouseleave" } as const;

/** Puts each chart in the state, then reads its label paint and hides the label. */
const probe = async (
  page: Page,
  state: keyof typeof stateEvents,
): Promise<ReadonlyArray<Probe>> => {
  const raw = await page.evaluate(
    ({ count, event }) =>
      Array.from({ length: count }, (_, index) => {
        const chart: unknown = Reflect.get(window, `chart${index}`);
        const host = chart instanceof HTMLElement ? chart : document.createElement("div");
        const segment = host.querySelector<SVGRectElement>(".segment");
        const label = host.querySelector<SVGTextElement>(".seg-value");
        if (segment === null || label === null) {
          return null;
        }
        if (event !== null) {
          segment.dispatchEvent(new MouseEvent(event, { clientX: -500, clientY: -500 }));
        }
        label.style.setProperty("visibility", "hidden");
        const box = segment.getBoundingClientRect();
        return {
          fill: label.getAttribute("fill") ?? "",
          stroke: label.getAttribute("stroke") ?? "none",
          strokeWidth: Number.parseFloat(getComputedStyle(label).strokeWidth),
          paintOrder: getComputedStyle(label).paintOrder,
          filter: segment.style.filter,
          x: Math.floor(box.x + box.width / 2),
          y: Math.floor(box.y + box.height / 2),
        };
      }),
    { count: cases.length, event: stateEvents[state] },
  );
  return raw.map((item) =>
    item === null
      ? { fill: "", halo: null, outlined: false, filter: "", x: 0, y: 0 }
      : {
          ...item,
          halo: item.stroke === "none" ? null : item.stroke,
          outlined: item.strokeWidth >= 2 && item.paintOrder.startsWith("stroke"),
        },
  );
};

const bytes = (hex: string): ReadonlyArray<number> =>
  [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));

/** The contrast of two colors, each as `[r, g, b]` bytes. */
const contrast = (first: ReadonlyArray<number>, second: ReadonlyArray<number>): number => {
  const luminance = (rgb: ReadonlyArray<number>): number => {
    const [r = 0, g = 0, b = 0] = rgb.map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const lighter = Math.max(luminance(first), luminance(second));
  const darker = Math.min(luminance(first), luminance(second));
  return (lighter + 0.05) / (darker + 0.05);
};

/** The probes of a state with the painted pixel below each label. */
const sample = async (page: Page, state: "rest" | "hover"): Promise<ReadonlyArray<Sample>> => {
  const probes = await probe(page, state);
  const shot = PNG.sync.read(await page.screenshot());
  await page.evaluate(() => {
    for (const label of document.querySelectorAll<SVGTextElement>(".seg-value")) {
      label.style.removeProperty("visibility");
    }
  });
  return probes.map((item) => {
    const offset = (item.y * shot.width + item.x) * 4;
    return { ...item, pixel: Array.from(shot.data.subarray(offset, offset + 3)) };
  });
};

type Sample = Probe & { readonly pixel: ReadonlyArray<number> };

/** A problem when the label has neither 4.5:1 on its pixel nor an outline with 4.5:1. */
const contrastProblem = (name: string, item: Sample | undefined): ReadonlyArray<string> => {
  if (item === undefined || item.fill === "") {
    return [`${name}: no label`];
  }
  const ratio = contrast(bytes(item.fill), item.pixel);
  const outline =
    item.halo === null || !item.outlined ? 0 : contrast(bytes(item.fill), bytes(item.halo));
  return ratio >= 4.5 || outline >= 4.5
    ? []
    : [`${name}: ${ratio.toFixed(3)}:1 on ${item.pixel.join(",")}`];
};

/** The filter and the label paint of each state, for the check of the hover cycle. */
const cycle = (item: Probe | undefined): Pick<Probe, "fill" | "halo" | "filter"> => ({
  fill: item?.fill ?? "",
  halo: item?.halo ?? null,
  filter: item?.filter ?? "",
});

describe("the value label of a segmented bar", () => {
  it("is readable on the painted pixel below it, at rest and on hover", async () => {
    const page = await openPage();
    const rest = await sample(page, "rest");
    const hover = await sample(page, "hover");
    const leave = await probe(page, "leave");
    await page.close();
    const names = cases.map(({ surface: card, fill }) => `${fill} on ${card.name}`);
    const problems = names.flatMap((name, index) => [
      ...contrastProblem(`${name} (rest)`, rest[index]),
      ...contrastProblem(`${name} (hover)`, hover[index]),
    ]);
    expect(problems).toEqual([]);
    // The hover state shows the strong glow. Leaving the segment brings back the rest state.
    const filters = names.map((name, index) => ({
      name,
      rest: rest[index]?.filter.includes("subtle-glow-0"),
      hover: /-glow-0/.test(hover[index]?.filter ?? "") && !hover[index]?.filter.includes("subtle"),
      leave: cycle(leave[index]),
    }));
    expect(filters).toEqual(
      names.map((name, index) => ({ name, rest: true, hover: true, leave: cycle(rest[index]) })),
    );
    // An opaque named color is never close to mid grey, so its label needs no outline.
    const named = cases.flatMap((item, index) =>
      ["teal", "violet", "security"].includes(item.fill) ? [rest[index], hover[index]] : [],
    );
    expect(named.filter((item) => item?.halo !== null)).toEqual([]);
  }, 120_000);
});
