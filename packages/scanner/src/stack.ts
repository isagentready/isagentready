/**
 * Helpers for walks with an explicit stack. A scanned site sets the depth of
 * its HTML and JSON, so a walk over them must not use recursion (see "Limits
 * of a scanned page" in the port guide).
 */

/** Pushes the items in reverse order, so that the first item is on top. */
export const pushReversed = <A>(stack: Array<A>, items: ReadonlyArray<A>): void => {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item !== undefined) {
      stack.push(item);
    }
  }
};
