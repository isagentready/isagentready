/** A click on a radar axis opens the category section of the axis and scrolls to it. */

const scrollGutter = 16;

/** The height of the sticky layers, so the target stays below them. */
const stickyOffset = (root: Document): number =>
  [...root.querySelectorAll("[data-sticky-layer]")].reduce(
    (total, layer) => total + layer.getBoundingClientRect().height,
    scrollGutter,
  );

type RadarTargetOptions = {
  readonly focus?: boolean;
  readonly document?: Document;
  readonly scrollTo?: (options: ScrollToOptions) => void;
  readonly requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  readonly scrollY?: number;
};

/** Opens the `<details>` with the id, scrolls to it and optionally focuses its summary. */
export const activateRadarTarget = (
  targetId: string,
  options: RadarTargetOptions = {},
): boolean => {
  const root = options.document ?? window.document;
  const target = root.getElementById(targetId);
  if (!(target instanceof HTMLDetailsElement)) {
    return false;
  }
  target.open = true;
  const top = Math.max(
    0,
    target.getBoundingClientRect().top + (options.scrollY ?? window.scrollY) - stickyOffset(root),
  );
  (options.scrollTo ?? ((scroll) => window.scrollTo(scroll)))({ behavior: "smooth", top });
  if (options.focus === true) {
    const summary = target.querySelector("summary");
    (options.requestAnimationFrame ?? ((callback) => window.requestAnimationFrame(callback)))(() =>
      summary?.focus({ preventScroll: true }),
    );
  }
  return true;
};
