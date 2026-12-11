/**
 * Draws each chart renderer that starts a D3 transition, with the animation on, and moves the
 * pointer over each chart element. The test builds this module for production. Each renderer
 * loads in its own lazy chunk, as in the app. The module writes the error messages as JSON to
 * `document.body.dataset.chartErrors`.
 */

const errors: Array<string> = [];

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

window.addEventListener("error", (event) => {
  errors.push(message(event.error ?? event.message));
});

const container = (id: string): HTMLElement => {
  const element = document.createElement("div");
  element.id = id;
  // happy-dom does no layout, so the container gets a fixed width.
  Object.defineProperty(element, "clientWidth", { value: 400 });
  document.body.appendChild(element);
  return element;
};

/** Sends the hover events that start a transition to each element of the chart. */
const hover = (element: HTMLElement): void => {
  for (const node of element.querySelectorAll("*")) {
    for (const type of ["mouseenter", "mouseleave"]) {
      node.dispatchEvent(new MouseEvent(type, { bubbles: false, clientX: 10, clientY: 10 }));
    }
  }
};

const categories = [
  { axis: "AI Discovery", value: 85, weight: 30, color: "discovery", band: "green" },
  { axis: "Structured Data", value: 72, weight: 25, color: "search", band: "green" },
  { axis: "Semantics", value: 60, weight: 15, color: "semantics", band: "orange" },
  { axis: "Agent Protocols", value: 45, weight: 15, color: "api", band: "orange" },
];

const segments = categories.map(({ axis, value }) => ({ label: axis, value }));

const charts: ReadonlyArray<readonly [string, (element: HTMLElement) => Promise<void>]> = [
  [
    "segmented bar",
    async (element) => {
      const { renderSegmentedBar } = await import("../../../src/charts/draw/segmented-bar.ts");
      renderSegmentedBar(
        element,
        {
          segments,
          height: 24,
          showLabels: true,
          showValues: true,
          showPercent: true,
          animate: true,
          barRadius: 6,
          gap: 2,
        },
        true,
      );
    },
  ],
  [
    "bar chart",
    async (element) => {
      const { renderBarChart } = await import("../../../src/charts/draw/bar-chart.ts");
      renderBarChart(
        element,
        {
          data: segments.map((segment, index) => ({ ...segment, active: index === 0 })),
          color: "teal",
          height: 200,
          showLabels: true,
          showValues: true,
          showGrid: true,
          animate: true,
          valueFormat: "",
          barRadius: 4,
        },
        true,
      );
    },
  ],
  [
    "donut chart",
    async (element) => {
      const { renderDonutChart } = await import("../../../src/charts/draw/donut-chart.ts");
      renderDonutChart(
        element,
        {
          segments,
          height: 200,
          innerRadiusRatio: 0.6,
          showLabels: true,
          showLegend: true,
          showTotal: true,
          totalLabel: "Total",
          animate: true,
          cornerRadius: 4,
          padAngle: 0.02,
        },
        true,
      );
    },
  ],
  [
    "line chart",
    async (element) => {
      const { renderLineChart } = await import("../../../src/charts/draw/line-chart.ts");
      renderLineChart(
        element,
        {
          series: [
            {
              key: "score",
              label: "Score",
              data: [
                { x: 1, y: 40 },
                { x: 2, y: 60 },
                { x: 3, y: 75 },
              ],
            },
          ],
          height: 200,
          showArea: true,
          showDots: true,
          showGrid: true,
          showCrosshair: true,
          curve: "monotone",
          animate: true,
          xType: "linear",
          yFormat: "",
        },
        true,
      );
    },
  ],
  [
    "radar chart",
    async (element) => {
      const { mountRadarChart } = await import("../../../src/charts/draw/radar-chart.ts");
      mountRadarChart(element, {
        data: categories,
        color: "teal",
        height: 320,
        compact: false,
        showLabels: true,
        showValues: true,
        showWeights: false,
        showGrid: true,
        levels: 5,
        wl: null,
        wt: null,
        fillOpacity: 0.2,
        animate: true,
      });
    },
  ],
  [
    "segmented gauge",
    async (element) => {
      const { mountSegmentedGauge } = await import("../../../src/charts/draw/segmented-gauge.ts");
      mountSegmentedGauge(element, {
        segments: categories.map(({ axis, value, weight, color }) => ({
          label: axis,
          value,
          max: 100,
          weight,
          color,
        })),
        size: "lg",
        label: null,
        showValue: true,
        showGrade: true,
        showLegend: true,
        animate: true,
        trackColor: null,
      });
    },
  ],
];

for (const [name, draw] of charts) {
  const element = container(name.replaceAll(" ", "-"));
  await draw(element)
    .then(() => hover(element))
    .catch((error: unknown) => {
      errors.push(`${name}: ${message(error)}`);
    });
}

document.body.dataset["chartErrors"] = JSON.stringify(errors);

// The top-level await needs a module.
export {};
