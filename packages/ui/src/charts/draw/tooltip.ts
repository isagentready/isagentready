/** The tooltip of the charts: one absolutely positioned element in the chart container. */
import { chartTheme, getScoreBandColor, type ChartTheme } from "./theme.ts";

const offset = 12;
const tooltipClass = "chart-tooltip";

const tooltipStyle: Readonly<Record<string, string>> = {
  position: "absolute",
  top: "0",
  left: "0",
  "pointer-events": "none",
  opacity: "0",
  transition: "opacity 150ms ease, transform 150ms ease",
  "z-index": "50",
  "border-radius": "0.75rem",
  padding: "8px 12px",
  "font-size": "0.75rem",
  "font-family": "var(--font-body, sans-serif)",
  "line-height": "1.4",
  "white-space": "nowrap",
  "backdrop-filter": "blur(12px)",
  "-webkit-backdrop-filter": "blur(12px)",
};

/**
 * The surface of the tooltip in each theme. The tooltip follows the theme of the chart, so the
 * color dots of the series keep the contrast that they have on the chart surface. The labels use
 * `--tooltip-muted`, a solid color with at least 4.5:1 on the tooltip.
 */
export const tooltipSurfaces: Readonly<Record<ChartTheme, Readonly<Record<string, string>>>> = {
  dark: {
    background: "rgba(26, 29, 35, 0.85)",
    color: "rgba(255, 255, 255, 0.87)",
    "--tooltip-muted": "#A9AEB8",
    border: "1px solid rgba(255, 255, 255, 0.08)",
    "box-shadow": "0 4px 20px rgba(0,0,0,0.3)",
  },
  light: {
    background: "rgba(255, 255, 255, 0.96)",
    color: "rgba(0, 0, 0, 0.87)",
    "--tooltip-muted": "#575D68",
    border: "1px solid rgba(0, 0, 0, 0.08)",
    "box-shadow": "0 4px 20px rgba(0,0,0,0.12)",
  },
};

const styled = <E extends HTMLElement>(element: E, style: Readonly<Record<string, string>>): E => {
  for (const [property, value] of Object.entries(style)) {
    element.style.setProperty(property, value);
  }
  return element;
};

const getTooltip = (container: HTMLElement): HTMLElement => {
  const existing = container.querySelector<HTMLElement>(`.${tooltipClass}`);
  if (existing !== null) {
    return existing;
  }
  const tip = styled(document.createElement("div"), tooltipStyle);
  tip.className = tooltipClass;
  container.appendChild(tip);
  return tip;
};

/** The tooltip of the container, with the surface of the current theme of the container. */
const themedTooltip = (container: HTMLElement): HTMLElement =>
  styled(getTooltip(container), tooltipSurfaces[chartTheme(container)]);

const span = (text: string, style: Readonly<Record<string, string>>): HTMLElement => {
  const element = styled(document.createElement("span"), style);
  element.textContent = text;
  return element;
};

/** Places the tooltip next to the point and inside the container. */
const place = (
  container: HTMLElement,
  tip: HTMLElement,
  x: number,
  y: number,
  wasHidden: boolean,
): void => {
  const tipRect = tip.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  const right = x + offset;
  const left = right + tipRect.width > containerRect.width ? x - tipRect.width - offset : right;
  const top = Math.max(
    4,
    Math.min(y - tipRect.height / 2, containerRect.height - tipRect.height - 4),
  );
  if (wasHidden) {
    tip.style.transition = "none";
    tip.style.transform = `translate(${left}px, ${top}px)`;
    void tip.offsetTop;
    tip.style.transition = "opacity 150ms ease, transform 80ms ease-out";
  } else {
    tip.style.transform = `translate(${left}px, ${top}px)`;
  }
  tip.style.opacity = "1";
};

export type TooltipItem = {
  readonly color: string;
  readonly label: string;
  readonly value: string;
};

/** Shows a tooltip with one row per item: a color dot, a label and a value. */
export const showTooltip = (
  container: HTMLElement,
  x: number,
  y: number,
  items: ReadonlyArray<TooltipItem>,
): void => {
  const tip = themedTooltip(container);
  const wasHidden = tip.style.opacity === "0";
  tip.replaceChildren(
    ...items.map((item) => {
      const row = styled(document.createElement("div"), {
        display: "flex",
        "align-items": "center",
        gap: "8px",
        margin: "2px 0",
      });
      const parts = [
        span("", {
          width: "8px",
          height: "8px",
          "border-radius": "50%",
          background: item.color,
          "flex-shrink": "0",
        }),
        span(item.label, { color: "var(--tooltip-muted)" }),
        span(item.value, { "font-weight": "600", "margin-left": "auto", "padding-left": "12px" }),
      ];
      // The Workers types add an `Element.append` overload, so the code uses `appendChild`.
      for (const part of parts) {
        row.appendChild(part);
      }
      return row;
    }),
  );
  place(container, tip, x, y, wasHidden);
};

/** Shows a tooltip with a label, a value and an optional change. */
export const showSimpleTooltip = (
  container: HTMLElement,
  x: number,
  y: number,
  label: string | null,
  value: string | number,
  change?: { readonly text: string; readonly color?: string },
): void => {
  const tip = themedTooltip(container);
  const wasHidden = tip.style.opacity === "0";
  const parts: Array<HTMLElement> = [];
  if (label !== null && label !== "") {
    parts.push(
      styled(document.createElement("div"), {
        color: "var(--tooltip-muted)",
        "font-size": "0.6875rem",
        "margin-bottom": "2px",
      }),
    );
    parts[0]?.appendChild(document.createTextNode(label));
  }
  const valueElement = styled(document.createElement("div"), {
    "font-weight": "600",
    "font-size": "0.875rem",
  });
  valueElement.textContent = String(value);
  parts.push(valueElement);
  if (change !== undefined) {
    const changeElement = styled(document.createElement("div"), {
      // The change is small text, so it uses the success token, which has text contrast in both themes.
      color: change.color ?? getScoreBandColor("green", container) ?? "inherit",
      "font-size": "0.6875rem",
      "margin-top": "2px",
    });
    changeElement.textContent = change.text;
    parts.push(changeElement);
  }
  tip.replaceChildren(...parts);
  place(container, tip, x, y, wasHidden);
};

export const hideTooltip = (container: HTMLElement): void => {
  const tip = container.querySelector<HTMLElement>(`.${tooltipClass}`);
  if (tip !== null) {
    tip.style.opacity = "0";
  }
};

/** The position of the pointer in the container. */
export const pointerIn = (
  element: HTMLElement,
  event: MouseEvent,
): { readonly x: number; readonly y: number; readonly rect: DOMRect } => {
  const rect = element.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top, rect };
};

/** Moves the visible tooltip with the pointer. */
export const moveTooltip = (element: HTMLElement, event: MouseEvent): void => {
  const { x, y, rect } = pointerIn(element, event);
  const tip = element.querySelector<HTMLElement>(`.${tooltipClass}`);
  if (tip !== null) {
    const right = x + offset;
    const tipLeft = right + tip.offsetWidth > rect.width ? x - tip.offsetWidth - offset : right;
    const top = Math.max(4, Math.min(y - tip.offsetHeight / 2, rect.height - tip.offsetHeight - 4));
    tip.style.transform = `translate(${tipLeft}px, ${top}px)`;
  }
};
