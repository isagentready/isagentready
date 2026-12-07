/**
 * CountUp: animates a number from `data-from` to `data-to` when the element scrolls into view.
 *
 * Data attributes: `data-from` (default 0), `data-to`, `data-duration` (default 800 ms),
 * `data-format` (`comma` for thousands separators), `data-prefix` and `data-suffix`.
 * The number goes into the `[data-count-value]` child, or into the element itself.
 * The server HTML holds the final text (`countText`), so a page without JavaScript shows the
 * real value. A count that is in view when the hook mounts keeps that text: an animation would
 * first show the start value, so the visitor would see the number jump down. A count below the
 * fold shows the start value at once and animates when it scrolls into view.
 */
import type { DomHook } from "./use-dom-hook.ts";

const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

const prefersReducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Formats a value. The `comma` format adds thousands separators. */
const formatCount = (value: number, format: string | undefined): string =>
  format === "comma" ? value.toLocaleString("en-US") : String(value);

/** The text of a count: the prefix, the formatted value and the suffix. */
export const countText = (
  value: number,
  options: {
    readonly format?: string | undefined;
    readonly prefix?: string | undefined;
    readonly suffix?: string | undefined;
  },
): string => `${options.prefix ?? ""}${formatCount(value, options.format)}${options.suffix ?? ""}`;

/** The value at `progress` (0 to 1) of an animation from `from` to `to`. */
const countAt = (from: number, to: number, progress: number): number =>
  Math.round(from + (to - from) * easeOutCubic(Math.min(progress, 1)));

const animate = (element: HTMLElement, target: Element, frame: { id: number }): void => {
  const { dataset } = element;
  const from = Number.parseInt(dataset["from"] ?? "0", 10);
  const to = Number.parseInt(dataset["to"] ?? "", 10);
  const duration = Number.parseInt(dataset["duration"] ?? "800", 10);
  const text = (value: number): string =>
    countText(value, {
      format: dataset["format"],
      prefix: dataset["prefix"],
      suffix: dataset["suffix"],
    });
  if (Number.isNaN(to)) {
    return;
  }
  if (prefersReducedMotion() || duration <= 0) {
    target.textContent = text(to);
    return;
  }
  const start = performance.now();
  const tick = (now: number): void => {
    const progress = (now - start) / duration;
    target.textContent = text(countAt(from, to, progress));
    if (progress < 1) {
      frame.id = requestAnimationFrame(tick);
    }
  };
  cancelAnimationFrame(frame.id);
  frame.id = requestAnimationFrame(tick);
};

/** What the hook does at mount: keep the final text, or show the start value and animate later. */
export const countStart = (state: {
  readonly visibleAtMount: boolean;
  readonly reducedMotion: boolean;
}): "keep" | "animate" => (state.visibleAtMount || state.reducedMotion ? "keep" : "animate");

/** The element is in the viewport now. */
const inViewport = (element: Element): boolean => {
  const box = element.getBoundingClientRect();
  return box.bottom > 0 && box.top < window.innerHeight;
};

export const countUp: DomHook<HTMLElement> = (element) => {
  const target = element.querySelector("[data-count-value]") ?? element;
  const frame = { id: 0 };
  if (
    countStart({ visibleAtMount: inViewport(element), reducedMotion: prefersReducedMotion() }) ===
    "keep"
  ) {
    return () => undefined;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.unobserve(element);
        animate(element, target, frame);
      }
    },
    { threshold: 0.1 },
  );
  observer.observe(element);
  return () => {
    cancelAnimationFrame(frame.id);
    observer.disconnect();
  };
};
