/**
 * The script of the test pages of `hydration-history-browser.test.ts`. It starts the hydration
 * history of the page, as the router module does, and gives it to the test as `window.hydration`.
 */
import { hydrationHistory } from "../../../src/shell/hydration-history.ts";

Reflect.set(window, "hydration", hydrationHistory(window));
