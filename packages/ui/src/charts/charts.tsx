/**
 * The chart components. Each one renders a container with the config in `data-config`, the same
 * markup as the Phoenix chart components. A renderer draws the chart with D3 after the mount.
 */
import {
  useEffect,
  useEffectEvent,
  useRef,
  type CSSProperties,
  type ReactElement,
  type RefObject,
} from "react";
import { cx } from "../lib/cx.ts";
import { hostChart as host } from "./draw/chart-host.ts";
import { scoreBand, scoreBands, type ScoreBand } from "../lib/helpers.tsx";
import { encodeConfig, type Json } from "./json.ts";
import { startLazyChart, type LazyChartOptions, type Mount } from "./lazy-chart.ts";

/** The grade bands as `[minimum score, grade]`, highest first. A port of `Scoring.grade_bands/0`. */
export const gradeBands: ReadonlyArray<readonly [number, string]> = [
  [95, "A+"],
  [80, "A"],
  [70, "B"],
  [40, "C"],
  [20, "D"],
  [0, "F"],
];

/** The letter grade of a score. A port of `Scoring.letter_grade/1`. */
export const letterGrade = (
  score: number,
  grades: ReadonlyArray<readonly [number, string]> = gradeBands,
): string => grades.find(([minimum]) => score >= minimum)?.[1] ?? "F";

/**
 * The grade and color thresholds of a methodology version, highest first. The
 * default is the scale of the Elixir versions; a report of methodology
 * 2027-01 passes its own scale, so 70 to 74 is orange and no grade is A+.
 */
export type ChartScale = {
  readonly grades: ReadonlyArray<readonly [number, string]>;
  readonly bands: ReadonlyArray<readonly [number, ScoreBand]>;
};

/** The scale of the Elixir methodology versions. */
export const defaultScale: ChartScale = { grades: gradeBands, bands: scoreBands };

/**
 * The scale of a report from its published grade bands. A grade in `green`
 * starts the green band, a grade in `orange` the orange band; below is red.
 */
export const scaleFromGradeBands = (
  bands: ReadonlyArray<{ readonly grade: string; readonly min_score: number }>,
  green: ReadonlyArray<string>,
  orange: ReadonlyArray<string>,
): ChartScale => {
  const sorted = [...bands].sort((left, right) => right.min_score - left.min_score);
  const lowest = (grades: ReadonlyArray<string>): number | undefined =>
    sorted.filter((band) => grades.includes(band.grade)).at(-1)?.min_score;
  const greenMin = lowest(green);
  const orangeMin = lowest(orange);
  return {
    grades: sorted.map((band) => [band.min_score, band.grade] as const),
    bands: [
      ...(greenMin === undefined ? [] : [[greenMin, "green"] as const]),
      ...(orangeMin === undefined ? [] : [[orangeMin, "orange"] as const]),
      [0, "red"] as const,
    ],
  };
};

const useChart = (
  load: () => Promise<Mount>,
  config: string,
  options?: LazyChartOptions,
): RefObject<HTMLDivElement | null> => {
  const ref = useRef<HTMLDivElement>(null);
  const start = useEffectEvent((element: HTMLDivElement) => startLazyChart(element, load, options));
  // The encoded config holds every input of the renderer, so a new config starts the chart again.
  useEffect(() => {
    const element = ref.current;
    return element === null ? undefined : start(element);
  }, [config]);
  return ref;
};

type ContainerProps = {
  readonly id: string;
  readonly config: string;
  readonly load: () => Promise<Mount>;
  readonly className: string;
  readonly style: CSSProperties;
  readonly role: "img" | "group";
  readonly label: string;
  readonly options?: LazyChartOptions;
  readonly radar?: boolean;
};

const ChartContainer = ({
  id,
  config,
  load,
  className,
  style,
  role,
  label,
  options,
  radar = false,
}: ContainerProps): ReactElement => {
  const ref = useChart(load, config, options);
  return (
    <div
      ref={ref}
      id={id}
      data-config={config}
      data-radar-chart={radar ? "" : undefined}
      className={className}
      style={style}
      role={role}
      aria-label={label}
    />
  );
};

type Common = {
  readonly id: string;
  readonly animate?: boolean | undefined;
  readonly className?: string | undefined;
};

// ── Bar chart ─────────────────────────────────────────────────────────

export type BarChartProps = Common & {
  readonly data: ReadonlyArray<{
    readonly label: string;
    readonly value: number;
    readonly active?: boolean | undefined;
  }>;
  readonly color?: string | undefined;
  readonly height?: number | undefined;
  readonly showLabels?: boolean | undefined;
  readonly showValues?: boolean | undefined;
  readonly showGrid?: boolean | undefined;
  readonly valueFormat?: "number" | "percent" | "currency" | undefined;
  readonly barRadius?: number | undefined;
};

/** Vertical bars with a stagger animation. */
export const BarChart = ({
  id,
  data,
  color = "coral",
  height = 240,
  showLabels = true,
  showValues = false,
  showGrid = true,
  animate = true,
  valueFormat = "number",
  barRadius = 6,
  className,
}: BarChartProps): ReactElement => {
  const config = {
    data,
    color,
    height,
    showLabels,
    showValues,
    showGrid,
    animate,
    valueFormat,
    barRadius,
  };
  return (
    <ChartContainer
      id={id}
      config={encodeConfig(config)}
      load={() =>
        import("./draw/bar-chart.ts").then(
          (module) => (element: HTMLElement) => host(element, config, module.renderBarChart),
        )
      }
      className={cx("relative w-full", className)}
      style={{ height: `${height}px` }}
      role="img"
      label="Bar chart"
    />
  );
};

// ── Line chart ────────────────────────────────────────────────────────

export type LineSeries = {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly data: ReadonlyArray<{ readonly x: number | string; readonly y: number }>;
  readonly dashed?: boolean | undefined;
};

export type LineChartProps = Common & {
  readonly series: ReadonlyArray<LineSeries>;
  readonly height?: number | undefined;
  readonly showArea?: boolean | undefined;
  readonly showDots?: boolean | undefined;
  readonly showGrid?: boolean | undefined;
  readonly showCrosshair?: boolean | undefined;
  readonly curve?: "linear" | "monotone" | "step" | "natural" | "basis" | undefined;
  readonly xType?: "number" | "category" | undefined;
  readonly yFormat?: "number" | "percent" | "currency" | undefined;
};

/** A line or area chart with several series, a crosshair and a tooltip. */
export const LineChart = ({
  id,
  series,
  height = 240,
  showArea = false,
  showDots = false,
  showGrid = true,
  showCrosshair = true,
  curve = "monotone",
  animate = true,
  xType = "number",
  yFormat = "number",
  className,
}: LineChartProps): ReactElement => {
  const config = {
    series,
    height,
    showArea,
    showDots,
    showGrid,
    showCrosshair,
    curve,
    animate,
    xType,
    yFormat,
  };
  return (
    <ChartContainer
      id={id}
      config={encodeConfig(config)}
      load={() =>
        import("./draw/line-chart.ts").then(
          (module) => (element: HTMLElement) => host(element, config, module.renderLineChart),
        )
      }
      className={cx("relative w-full", className)}
      style={{ height: `${height}px` }}
      role="img"
      label="Line chart"
    />
  );
};

// ── Radar chart ───────────────────────────────────────────────────────

export type RadarDatum = {
  readonly axis: string;
  readonly value: number;
  readonly weight?: number | undefined;
  readonly color?: string | undefined;
  /** The score band of the value. The default is the band of the current scale. */
  readonly band?: ScoreBand | undefined;
  /** The anchor of the category section that a click on the axis opens. */
  readonly target?: string | undefined;
};

export type RadarChartProps = Common & {
  readonly data: ReadonlyArray<RadarDatum>;
  /** The translated accessible name of the chart. */
  readonly ariaLabel: string;
  readonly weightLabel?: string | null | undefined;
  readonly weightTooltipLabel?: string | null | undefined;
  readonly color?: string | undefined;
  readonly height?: number | undefined;
  /** `sm` is the compact card variant. */
  readonly size?: "default" | "sm" | undefined;
  readonly showLabels?: boolean | undefined;
  readonly showValues?: boolean | undefined;
  readonly showWeights?: boolean | undefined;
  readonly showGrid?: boolean | undefined;
  readonly levels?: number | undefined;
  readonly fillOpacity?: number | undefined;
};

/** The size of the radar container: square with labels, fixed without labels. */
const radarStyle = (showLabels: boolean, height: number): CSSProperties =>
  showLabels
    ? { width: `min(100%, ${height}px)`, aspectRatio: "1 / 1" }
    : { width: `${height}px`, height: `${height}px` };

const radarHeights = { sm: 180, default: 320 } as const;
const compactLevels = 3;

/** The radar data with the score band of each value. */
const withBands = (
  data: ReadonlyArray<RadarDatum>,
): ReadonlyArray<RadarDatum & { readonly band: string }> =>
  data.map((datum) => ({ ...datum, band: datum.band ?? scoreBand(datum.value) }));

type RadarConfig = Parameters<typeof import("./draw/radar-chart.ts").mountRadarChart>[1];

const radarLoader = (config: RadarConfig) => (): Promise<Mount> =>
  import("./draw/radar-chart.ts").then(
    (module) => (element: HTMLElement) => module.mountRadarChart(element, config),
  );

/** A radar chart of the scanner categories. In a closed `<details>`, it loads when the details opens. */
export const RadarChart = ({
  id,
  data,
  ariaLabel,
  weightLabel = null,
  weightTooltipLabel = null,
  color = "teal",
  height,
  size = "default",
  showLabels = true,
  showValues = true,
  showWeights = false,
  showGrid = true,
  levels = 5,
  fillOpacity = 0.2,
  animate = true,
  className,
}: RadarChartProps): ReactElement => {
  const compact = size === "sm";
  const computedHeight = height ?? radarHeights[size];
  const config = {
    data: withBands(data),
    color,
    height: computedHeight,
    compact,
    showLabels,
    showValues,
    showWeights,
    showGrid,
    levels: compact ? compactLevels : levels,
    wl: weightLabel,
    wt: weightTooltipLabel,
    fillOpacity,
    animate,
  };
  return (
    <ChartContainer
      id={id}
      config={encodeConfig(config)}
      load={radarLoader(config)}
      className={cx("relative flex justify-center", !showLabels && "shrink-0", className)}
      style={radarStyle(showLabels, computedHeight)}
      role="group"
      label={ariaLabel}
      options={{ wait: true, name: "radar chart" }}
      radar
    />
  );
};

// ── Comparison radar chart ────────────────────────────────────────────

export type ComparisonRadarChartProps = Common & {
  readonly data1: ReadonlyArray<RadarDatum>;
  readonly data2: ReadonlyArray<RadarDatum>;
  readonly domain1: string;
  readonly domain2: string;
  readonly height?: number | undefined;
  readonly showLabels?: boolean | undefined;
  readonly showValues?: boolean | undefined;
  readonly showWeights?: boolean | undefined;
  readonly showGrid?: boolean | undefined;
  readonly levels?: number | undefined;
};

/** A radar chart with the polygons of two websites. */
export const ComparisonRadarChart = ({
  id,
  data1,
  data2,
  domain1,
  domain2,
  height = 420,
  showLabels = true,
  showValues = true,
  showWeights = true,
  showGrid = true,
  levels = 5,
  animate = true,
  className,
}: ComparisonRadarChartProps): ReactElement => {
  const config = {
    data1,
    data2,
    domain1,
    domain2,
    height,
    showLabels,
    showValues,
    showWeights,
    showGrid,
    levels,
    animate,
  };
  return (
    <ChartContainer
      id={id}
      config={encodeConfig(config)}
      load={() =>
        import("./draw/comparison-radar-chart.ts").then(
          (module) => (element: HTMLElement) => module.mountComparisonRadarChart(element, config),
        )
      }
      className={cx("relative flex justify-center w-full", className)}
      style={{ height: `${height + 40}px` }}
      role="img"
      label={`Comparison radar chart: ${domain1} vs ${domain2}`}
    />
  );
};

// ── Donut chart ───────────────────────────────────────────────────────

export type ChartSegment = {
  readonly label: string;
  readonly value: number;
  readonly color?: string | undefined;
};

export type DonutChartProps = Common & {
  readonly segments: ReadonlyArray<ChartSegment>;
  readonly height?: number | undefined;
  readonly innerRadiusRatio?: number | undefined;
  readonly showLabels?: boolean | undefined;
  readonly showLegend?: boolean | undefined;
  readonly showTotal?: boolean | undefined;
  readonly totalLabel?: string | undefined;
  readonly cornerRadius?: number | undefined;
  readonly padAngle?: number | undefined;
};

/** A donut ring with a legend and a total in the center. */
export const DonutChart = ({
  id,
  segments,
  height = 280,
  innerRadiusRatio = 0.65,
  showLabels = false,
  showLegend = true,
  showTotal = true,
  totalLabel = "Total",
  animate = true,
  cornerRadius = 4,
  padAngle = 0.03,
  className,
}: DonutChartProps): ReactElement => {
  const config = {
    segments,
    height,
    innerRadiusRatio,
    showLabels,
    showLegend,
    showTotal,
    totalLabel,
    animate,
    cornerRadius,
    padAngle,
  };
  return (
    <ChartContainer
      id={id}
      config={encodeConfig(config)}
      load={() =>
        import("./draw/donut-chart.ts").then(
          (module) => (element: HTMLElement) => host(element, config, module.renderDonutChart),
        )
      }
      className={cx("relative w-full", className)}
      style={{ height: `${height}px` }}
      role="img"
      label="Donut chart"
    />
  );
};

// ── Score gauge ───────────────────────────────────────────────────────

type GaugeSize = "xs" | "sm" | "md" | "lg";

export type ScoreGaugeProps = Common & {
  /** The score, from 0 to `max`. */
  readonly value: number;
  readonly max?: number | undefined;
  readonly size?: GaugeSize | undefined;
  /** A color name, a hex color, or `auto` for the color of the score band. */
  readonly color?: string | undefined;
  readonly label?: string | null | undefined;
  readonly showValue?: boolean | undefined;
  readonly showGrade?: boolean | undefined;
  readonly trackColor?: string | null | undefined;
  /** The grade and color thresholds of the methodology. The default is the Elixir scale. */
  readonly scale?: ChartScale | undefined;
};

const gaugeSizes: Readonly<Record<GaugeSize, number>> = { xs: 40, sm: 80, md: 120, lg: 200 };

/** An arc gauge of a score. */
export const ScoreGauge = ({
  id,
  value,
  max = 100,
  size = "lg",
  color = "auto",
  label = null,
  showValue = true,
  showGrade = false,
  animate = true,
  trackColor = null,
  scale = defaultScale,
  className,
}: ScoreGaugeProps): ReactElement => {
  const percent = max > 0 ? Math.round((value * 100) / max) : 0;
  const config = {
    value,
    max,
    grade: letterGrade(percent, scale.grades),
    band: scoreBand(percent, scale.bands),
    size,
    color,
    label,
    showValue,
    showGrade,
    animate,
    trackColor,
  };
  const pixels = gaugeSizes[size];
  return (
    <ChartContainer
      id={id}
      config={encodeConfig(config)}
      load={() =>
        import("./draw/score-gauge.ts").then(
          (module) => (element: HTMLElement) => module.mountScoreGauge(element, config),
        )
      }
      className={cx("relative inline-flex items-center justify-center", className)}
      style={{ width: `${pixels}px`, height: `${pixels}px` }}
      role="img"
      label={`Score gauge: ${value} out of ${max}`}
    />
  );
};

// ── Segmented bar ─────────────────────────────────────────────────────

export type SegmentedBarProps = Common & {
  readonly segments: ReadonlyArray<ChartSegment>;
  /** The bar thickness in pixels. */
  readonly height?: number | undefined;
  readonly showLabels?: boolean | undefined;
  readonly showValues?: boolean | undefined;
  readonly showPercent?: boolean | undefined;
  readonly barRadius?: number | undefined;
  readonly gap?: number | undefined;
};

/** A horizontal stacked bar with a legend. */
export const SegmentedBar = ({
  id,
  segments,
  height = 32,
  showLabels = true,
  showValues = false,
  showPercent = false,
  animate = true,
  barRadius = 8,
  gap = 2,
  className,
}: SegmentedBarProps): ReactElement => {
  const config = { segments, height, showLabels, showValues, showPercent, animate, barRadius, gap };
  return (
    <ChartContainer
      id={id}
      config={encodeConfig(config)}
      load={() =>
        import("./draw/segmented-bar.ts").then(
          (module) => (element: HTMLElement) => host(element, config, module.renderSegmentedBar),
        )
      }
      className={cx("relative w-full", className)}
      style={{ height: `${showLabels ? height + 56 : height}px` }}
      role="img"
      label="Segmented bar chart"
    />
  );
};

// ── Segmented gauge ───────────────────────────────────────────────────

type SegmentedGaugeSize = "sm" | "md" | "lg" | "xl";

export type GaugeSegmentProps = ChartSegment & {
  readonly max?: number | undefined;
  readonly weight?: number | undefined;
};

export type SegmentedGaugeProps = Common & {
  readonly segments: ReadonlyArray<GaugeSegmentProps>;
  /** The stored overall score. Without it, the renderer computes a weighted mean of the segments. */
  readonly overallScore?: number | undefined;
  /** The color band of the report methodology. */
  readonly band?: ScoreBand | undefined;
  /** The stored grade. The default is the grade of `overallScore`. */
  readonly grade?: string | undefined;
  readonly size?: SegmentedGaugeSize | undefined;
  readonly label?: string | null | undefined;
  readonly showValue?: boolean | undefined;
  readonly showGrade?: boolean | undefined;
  readonly showLegend?: boolean | undefined;
  readonly trackColor?: string | null | undefined;
  /** The grade and color thresholds of the methodology. The default is the Elixir scale. */
  readonly scale?: ChartScale | undefined;
};

const segmentedGaugeSizes: Readonly<
  Record<SegmentedGaugeSize, readonly [size: number, legendPadding: number]>
> = {
  sm: [120, 20],
  md: [180, 24],
  lg: [240, 28],
  xl: [320, 32],
};

const gaugeScore = (
  overallScore: number | undefined,
  grade: string | undefined,
  band: ScoreBand | undefined,
  scale: ChartScale,
): Readonly<Record<string, Json>> =>
  overallScore === undefined
    ? {
        scale: {
          grades: scale.grades.map(([minimum, name]) => [minimum, name]),
          bands: scale.bands.map(([minimum, name]) => [minimum, name]),
        },
      }
    : {
        overallScore,
        grade: grade ?? letterGrade(overallScore, scale.grades),
        band: band ?? scoreBand(overallScore, scale.bands),
      };

/** An arc gauge with one segment per category. */
export const SegmentedGauge = ({
  id,
  band,
  segments,
  overallScore,
  grade,
  size = "lg",
  label = null,
  showValue = true,
  showGrade = false,
  showLegend = true,
  animate = true,
  trackColor = null,
  scale = defaultScale,
  className,
}: SegmentedGaugeProps): ReactElement => {
  const config = {
    segments,
    size,
    label,
    showValue,
    showGrade,
    showLegend,
    animate,
    trackColor,
    ...gaugeScore(overallScore, grade, band, scale),
  };
  const [gaugeSize, legendPadding] = segmentedGaugeSizes[size];
  const legendHeight = showLegend ? segments.length * 20 + legendPadding : 0;
  return (
    <ChartContainer
      id={id}
      config={encodeConfig(config)}
      load={() =>
        import("./draw/segmented-gauge.ts").then(
          (module) => (element: HTMLElement) => module.mountSegmentedGauge(element, config),
        )
      }
      className={cx("relative inline-flex items-start justify-center", className)}
      style={{ width: `${gaugeSize}px`, height: `${gaugeSize + legendHeight}px` }}
      role="img"
      label="Segmented score gauge"
    />
  );
};

// ── Sparkline ─────────────────────────────────────────────────────────

export type SparklineChartProps = Common & {
  readonly data: ReadonlyArray<number>;
  readonly color?: string | undefined;
  readonly height?: number | undefined;
  readonly showArea?: boolean | undefined;
  readonly showEndDot?: boolean | undefined;
  readonly strokeWidth?: number | undefined;
  readonly curve?: "linear" | "monotone" | "natural" | "basis" | undefined;
};

/** A minimal line without axes. */
export const SparklineChart = ({
  id,
  data,
  color = "coral",
  height = 40,
  showArea = true,
  showEndDot = true,
  strokeWidth = 2,
  curve = "monotone",
  animate = true,
  className,
}: SparklineChartProps): ReactElement => {
  const config = { data, color, height, showArea, showEndDot, strokeWidth, curve, animate };
  return (
    <ChartContainer
      id={id}
      config={encodeConfig(config)}
      load={() =>
        import("./draw/sparkline-chart.ts").then(
          (module) => (element: HTMLElement) => host(element, config, module.renderSparkline),
        )
      }
      className={cx("relative w-full", className)}
      style={{ height: `${height}px` }}
      role="img"
      label="Sparkline chart"
    />
  );
};
