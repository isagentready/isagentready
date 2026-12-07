import { animate, type DOMKeyframesDefinition } from "motion";

type Easing = readonly [number, number, number, number];

export const easing = {
  enter: [0.16, 1, 0.3, 1],
  transition: [0.4, 0, 0.2, 1],
  elastic: [0.34, 1.56, 0.64, 1],
  decelerate: [0, 0, 0.2, 1],
} as const satisfies Readonly<Record<string, Easing>>;

export const duration = { fast: 200, normal: 400, slow: 800, draw: 1200, stagger: 60 } as const;

let reducedMotion: boolean | null = null;

/** True when the visitor asks for reduced motion. The answer follows a change of the setting. */
export const prefersReducedMotion = (): boolean => {
  if (reducedMotion === null) {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion = query.matches;
    query.addEventListener("change", (event) => {
      reducedMotion = event.matches;
    });
  }
  return reducedMotion;
};

type ElementOptions = {
  readonly duration?: number;
  readonly delay?: number;
  readonly easing?: Easing;
};

/** Animates the style of an element. With reduced motion, the element jumps to the last keyframe. */
export const animateElement = (
  element: Element,
  keyframes: DOMKeyframesDefinition,
  options: ElementOptions = {},
): void => {
  if (prefersReducedMotion()) {
    for (const [key, value] of Object.entries(keyframes)) {
      const last: unknown = Array.isArray(value) ? value.at(-1) : value;
      if (element instanceof HTMLElement || element instanceof SVGElement) {
        element.style.setProperty(
          key.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
          String(last),
        );
      }
    }
    return;
  }
  animate(element, keyframes, {
    duration: (options.duration ?? duration.normal) / 1000,
    ease: [...(options.easing ?? easing.enter)],
    delay: (options.delay ?? 0) / 1000,
  });
};

/** Draws an SVG path from start to end. The promise settles when the drawing ends. */
export const animatePathDraw = (
  path: SVGPathElement,
  options: ElementOptions = {},
): Promise<void> =>
  prefersReducedMotion()
    ? Promise.resolve()
    : animate(
        path,
        { pathLength: [0, 1] },
        {
          duration: (options.duration ?? duration.draw) / 1000,
          ease: [...(options.easing ?? easing.enter)],
          delay: (options.delay ?? 0) / 1000,
        },
      ).finished.then(() => undefined);
