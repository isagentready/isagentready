import type { Selection } from "d3";

export type Defs = Selection<SVGDefsElement, unknown, null, undefined>;

type Stop = readonly [offset: string, color: string, opacity: number];

/** A vertical linear gradient with the stops. */
const verticalGradient = (defs: Defs, id: string, stops: ReadonlyArray<Stop>): void => {
  const gradient = defs
    .append("linearGradient")
    .attr("id", id)
    .attr("x1", "0%")
    .attr("y1", "0%")
    .attr("x2", "0%")
    .attr("y2", "100%");
  for (const [offset, color, opacity] of stops) {
    gradient
      .append("stop")
      .attr("offset", offset)
      .attr("stop-color", color)
      .attr("stop-opacity", opacity);
  }
};

/** A vertical gradient from the color to transparent, for the area under a line. */
export const createAreaGradient = (
  defs: Defs,
  id: string,
  color: string,
  startOpacity = 0.35,
  endOpacity = 0.02,
): void =>
  verticalGradient(defs, id, [
    ["0%", color, startOpacity],
    ["100%", color, endOpacity],
  ]);

/**
 * A vertical gradient between two opaque colors, for a bar. Both stops stay opaque, so the bar
 * keeps the contrast of its colors on the surface (WCAG 1.4.11).
 */
export const createBarGradient = (
  defs: Defs,
  id: string,
  colorStart: string,
  colorEnd: string,
): void =>
  verticalGradient(defs, id, [
    ["0%", colorStart, 1],
    ["100%", colorEnd, 1],
  ]);

/** A colored glow around the source graphic. */
export const createGlowFilter = (
  defs: Defs,
  id: string,
  color: string,
  blur = 4,
  opacity = 0.4,
): void => {
  const filter = defs
    .append("filter")
    .attr("id", id)
    .attr("x", "-50%")
    .attr("y", "-50%")
    .attr("width", "200%")
    .attr("height", "200%");
  filter
    .append("feGaussianBlur")
    .attr("in", "SourceGraphic")
    .attr("stdDeviation", blur)
    .attr("result", "blur");
  filter
    .append("feFlood")
    .attr("flood-color", color)
    .attr("flood-opacity", opacity)
    .attr("result", "color");
  filter
    .append("feComposite")
    .attr("in", "color")
    .attr("in2", "blur")
    .attr("operator", "in")
    .attr("result", "coloredBlur");
  const merge = filter.append("feMerge");
  merge.append("feMergeNode").attr("in", "coloredBlur");
  merge.append("feMergeNode").attr("in", "SourceGraphic");
};

/** A blurred copy of the graphic at reduced opacity behind the graphic. */
export const createDimGlowFilter = (defs: Defs, id: string, blur: number, slope: number): void => {
  const filter = defs
    .append("filter")
    .attr("id", id)
    .attr("x", "-40%")
    .attr("y", "-40%")
    .attr("width", "180%")
    .attr("height", "180%");
  filter
    .append("feGaussianBlur")
    .attr("in", "SourceGraphic")
    .attr("stdDeviation", blur)
    .attr("result", "blur");
  filter
    .append("feComponentTransfer")
    .attr("in", "blur")
    .attr("result", "dimBlur")
    .append("feFuncA")
    .attr("type", "linear")
    .attr("slope", slope);
  const merge = filter.append("feMerge");
  merge.append("feMergeNode").attr("in", "dimBlur");
  merge.append("feMergeNode").attr("in", "SourceGraphic");
};
