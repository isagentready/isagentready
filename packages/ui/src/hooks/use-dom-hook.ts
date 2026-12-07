import type { RefObject } from "react";

/** Starts the behaviour on an element and returns the function that stops it. */
export type DomHook<E extends Element> = (element: E) => () => void;

/**
 * Starts a DOM behaviour on the element of `ref`. A component calls it in an effect, so it replaces
 * a LiveView hook: the effect is `mounted`, a change of the dependencies is `updated`, and the
 * cleanup is `destroyed`.
 */
export const mountOn = <E extends Element>(
  ref: RefObject<E | null>,
  hook: DomHook<E>,
): (() => void) | undefined => (ref.current === null ? undefined : hook(ref.current));
