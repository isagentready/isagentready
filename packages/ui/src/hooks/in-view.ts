/**
 * InView: adds the `in-view` class to the element and to its `[data-animate]` children when they
 * are 10% visible. The class starts the entry animations. Each element animates one time.
 */
import type { DomHook } from "./use-dom-hook.ts";

let shared: IntersectionObserver | null = null;

const observer = (): IntersectionObserver => {
  shared ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in-view");
          shared?.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.1 },
  );
  return shared;
};

const animated = (element: Element): ReadonlyArray<Element> => [
  ...(element.hasAttribute("data-animate") ? [element] : []),
  ...element.querySelectorAll("[data-animate]"),
];

const mounted = new WeakSet<Element>();

/** Restarts the animation of an element: the class goes, a reflow flushes the state, and the observer adds it again. */
const reset = (target: Element): void => {
  target.classList.remove("in-view");
  void target.getBoundingClientRect();
  observer().observe(target);
};

/** A new run on the same element is an update: the animations replay, the same as the LiveView hook. */
export const inView: DomHook<HTMLElement> = (element) => {
  const targets = animated(element);
  if (mounted.has(element)) {
    targets.filter((target) => target.classList.contains("in-view")).forEach(reset);
  }
  mounted.add(element);
  for (const target of targets) {
    if (!target.classList.contains("in-view")) {
      observer().observe(target);
    }
  }
  return () => {
    observer().unobserve(element);
    for (const target of targets) {
      observer().unobserve(target);
    }
  };
};
