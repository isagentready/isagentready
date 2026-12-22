/** The size that a view reports to its host. */
import type { Bridge, HostContext } from "./bridge.ts";

/**
 * Gives a function that reports the size of the content within the maximum
 * size of the host. The frame scrolls when the content is taller. A host can
 * answer a size with new dimensions, so the function sends a size only when it
 * differs from the last one. Without this rule, the two could loop.
 */
export const sizeReporter = (
  bridge: Pick<Bridge, "status" | "notifySize">,
  context: () => Pick<HostContext, "maxWidth" | "maxHeight">,
): (() => void) => {
  let last = "";
  return () => {
    if (bridge.status() !== "connected") {
      return;
    }
    const { maxWidth, maxHeight } = context();
    const box = document.body.getBoundingClientRect();
    const size = {
      width: Math.min(Math.ceil(box.width), maxWidth ?? Infinity),
      height: Math.min(Math.ceil(box.height), maxHeight ?? Infinity),
    };
    const key = `${size.width}x${size.height}`;
    if (key !== last) {
      last = key;
      bridge.notifySize(size);
    }
  };
};
