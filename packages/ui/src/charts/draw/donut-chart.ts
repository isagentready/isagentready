/** DonutChart: a ring of segments with a total in the center and a legend. */
import { arc, easeElasticOut, interpolate, pie, select, type PieArcDatum } from "d3";
// The `d3` package declares no side effects, so the production build drops the side effect
// of `d3-transition` that adds `selection.transition()`. This import keeps it in each chunk.
import "d3-transition";
import { duration, prefersReducedMotion } from "./animations.ts";
import type { ChartRender } from "./chart-host.ts";
import { definitionIds, definitionUrl } from "./definition-ids.ts";
import { appendAll, legendItem, pathTransition, styledElement } from "./dom.ts";
import { formatCompact, formatPercent } from "./formatters.ts";
import { createDimGlowFilter, createGlowFilter } from "./gradients.ts";
import { getColor, getThemeColors, sequenceColor } from "./theme.ts";
import { hideTooltip, showSimpleTooltip } from "./tooltip.ts";

type DonutChartConfig = {
  readonly segments: ReadonlyArray<{
    readonly label: string;
    readonly value: number;
    readonly color?: string | undefined;
  }>;
  readonly height: number;
  readonly innerRadiusRatio: number;
  readonly showLabels: boolean;
  readonly showLegend: boolean;
  readonly showTotal: boolean;
  readonly totalLabel: string;
  readonly animate: boolean;
  readonly cornerRadius: number;
  readonly padAngle: number;
};

type Segment = {
  readonly label: string;
  readonly value: number;
  readonly color: string;
  readonly glowId: string;
};

const legend = (segments: ReadonlyArray<Segment>, labelColor: string): HTMLDivElement => {
  const element = styledElement("div", {
    display: "flex",
    "flex-wrap": "wrap",
    "justify-content": "center",
    gap: "12px",
    "margin-top": "8px",
    "font-family": "var(--font-body, sans-serif)",
    "font-size": "11px",
  });
  element.className = "donut-legend";
  appendAll(
    element,
    segments.map((segment) => legendItem(segment.color, segment.label, labelColor)),
  );
  return element;
};

export const renderDonutChart: ChartRender<DonutChartConfig> = (element, config, animateNow) => {
  const width = element.clientWidth;
  if (width <= 0 || config.segments.length === 0) {
    return;
  }
  const legendHeight = config.showLegend ? 48 : 0;
  const chartHeight = config.height - legendHeight;
  const radius = Math.min(width, chartHeight) / 2 - 8;
  const theme = getThemeColors(element);
  const total = config.segments.reduce((sum, segment) => sum + segment.value, 0);
  const id = definitionIds(element, "donut-chart", [
    "glow",
    ...config.segments.map((_segment, index) => `segment-glow-${index}`),
  ]);
  const segments: ReadonlyArray<Segment> = config.segments.map((segment, index) => ({
    label: segment.label,
    value: segment.value,
    color: getColor(segment.color ?? sequenceColor(index), element),
    glowId: id(`segment-glow-${index}`),
  }));
  select(element).select("svg").remove();
  select(element).select(".donut-legend").remove();
  const svg = select(element)
    .append("svg")
    .attr("width", width)
    .attr("height", chartHeight)
    .attr("viewBox", `0 0 ${width} ${chartHeight}`);
  const defs = svg.append("defs");
  createGlowFilter(defs, id("glow"), "#fff", 3, 0.1);
  for (const segment of segments) {
    createDimGlowFilter(defs, segment.glowId, 3, 0.35);
  }
  const g = svg.append("g").attr("transform", `translate(${width / 2}, ${chartHeight / 2})`);
  const ring = arc<PieArcDatum<Segment>>()
    .innerRadius(radius * config.innerRadiusRatio)
    .outerRadius(radius)
    .cornerRadius(config.cornerRadius);
  const hoverRing = arc<PieArcDatum<Segment>>()
    .innerRadius(radius * config.innerRadiusRatio - 2)
    .outerRadius(radius + 6)
    .cornerRadius(config.cornerRadius);
  const arcs = pie<Segment>()
    .value((segment) => segment.value)
    .sort(null)
    .padAngle(config.padAngle)([...segments]);
  const paths = g
    .selectAll<SVGPathElement, PieArcDatum<Segment>>(".segment")
    .data(arcs)
    .enter()
    .append("path")
    .attr("class", "segment")
    .attr("fill", (datum) => datum.data.color)
    .attr("cursor", "pointer")
    .style("filter", (datum) => definitionUrl(datum.data.glowId))
    .style("transition", "filter 150ms ease");
  if (animateNow && config.animate && !prefersReducedMotion()) {
    paths.attr("d", (datum) => ring({ ...datum, endAngle: datum.startAngle }));
    paths.each((datum, index, nodes) => {
      const node = nodes[index];
      if (node !== undefined) {
        const angle = interpolate(datum.startAngle, datum.endAngle);
        select(node)
          .transition()
          .duration(duration.draw)
          .delay(index * 80)
          .ease(easeElasticOut.amplitude(1.01).period(0.7))
          .attrTween("d", () => (t) => ring({ ...datum, endAngle: angle(t) }) ?? "");
      }
    });
  } else {
    paths.attr("d", (datum) => ring(datum));
  }
  paths
    .on("mouseenter", (event: MouseEvent, datum) => {
      // The filter changes at once. A transition of a `url()` value runs through each number in it.
      pathTransition(event, 150)
        ?.attr("d", hoverRing(datum) ?? "")
        .selection()
        .style("filter", definitionUrl(id("glow")));
      const rect = element.getBoundingClientRect();
      const percent = total > 0 ? (datum.data.value / total) * 100 : 0;
      showSimpleTooltip(
        element,
        event.clientX - rect.left,
        event.clientY - rect.top,
        datum.data.label,
        formatCompact(datum.data.value),
        { text: formatPercent(percent) },
      );
    })
    .on("mouseleave", (event: MouseEvent, datum) => {
      pathTransition(event, 200)
        ?.attr("d", ring(datum) ?? "")
        .selection()
        .style("filter", definitionUrl(datum.data.glowId));
      hideTooltip(element);
    });
  if (config.showTotal) {
    const center = g.append("g").attr("text-anchor", "middle");
    center
      .append("text")
      .attr("dy", "-0.15em")
      .attr("fill", theme.text)
      .attr("font-size", `${Math.max(radius * 0.3, 20)}px`)
      .attr("font-weight", "700")
      .attr("font-family", "var(--font-display, sans-serif)")
      .text(formatCompact(total));
    center
      .append("text")
      .attr("dy", "1.4em")
      .attr("fill", theme.textMuted)
      .attr("font-size", "11px")
      .attr("font-weight", "500")
      .attr("text-transform", "uppercase")
      .attr("letter-spacing", "0.08em")
      .attr("font-family", "var(--font-body, sans-serif)")
      .text(config.totalLabel);
  }
  if (config.showLegend) {
    element.appendChild(legend(segments, theme.textMuted));
  }
};
