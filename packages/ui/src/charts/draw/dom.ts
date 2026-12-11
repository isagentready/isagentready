/** Small DOM helpers of the chart renderers. */
import { select, type Transition } from "d3";
// The `d3` package declares no side effects, so the production build drops the side effect
// of `d3-transition` that adds `selection.transition()`. This import keeps it in each chunk.
import "d3-transition";

/** Starts a transition of the SVG path that received the event. Returns null for another target. */
export const pathTransition = (
  event: Event,
  milliseconds: number,
): Transition<SVGPathElement, unknown, null, undefined> | null =>
  event.currentTarget instanceof SVGPathElement
    ? select(event.currentTarget).transition().duration(milliseconds)
    : null;

/** Creates an element with inline styles. The keys are CSS property names. */
export const styledElement = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  style: Readonly<Record<string, string>>,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  for (const [property, value] of Object.entries(style)) {
    element.style.setProperty(property, value);
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
};

/** Appends the children one by one. The Workers types add an `Element.append` overload, so this uses `appendChild`. */
export const appendAll = (parent: Node, children: ReadonlyArray<Node>): void => {
  for (const child of children) {
    parent.appendChild(child);
  }
};

/** A legend item: a colored dot and a label. */
export const legendItem = (
  color: string,
  label: string,
  labelColor: string,
  gap = "6px",
): HTMLDivElement => {
  const item = styledElement("div", { display: "flex", "align-items": "center", gap });
  appendAll(item, [
    styledElement("span", {
      width: "8px",
      height: "8px",
      "border-radius": "50%",
      background: color,
      "flex-shrink": "0",
    }),
    styledElement("span", { color: labelColor }, label),
  ]);
  return item;
};
