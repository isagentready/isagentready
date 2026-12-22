/**
 * The script of the test pages of the hydration history in Chromium. It starts the hydration
 * history of the page, as the router module does, and gives it to the test as `window.hydration`.
 *
 * `window.traversals` counts the calls of `history.go` that have no `popstate` event yet, so a
 * test can wait for the end of each traversal that the page started.
 */
import { hydrationHistory } from "../../../src/shell/hydration-history.ts";

Reflect.set(window, "traversals", 0);
const go = window.history.go.bind(window.history);
window.history.go = (delta?: number): void => {
  Reflect.set(window, "traversals", Number(Reflect.get(window, "traversals")) + 1);
  go(delta);
};
window.addEventListener("popstate", () => {
  Reflect.set(window, "traversals", Math.max(0, Number(Reflect.get(window, "traversals")) - 1));
});

Reflect.set(window, "hydration", hydrationHistory(window));
