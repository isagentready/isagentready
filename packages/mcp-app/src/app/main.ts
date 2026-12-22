/** The script of the app view. `scripts/views.ts` puts it into the HTML of the view. */
import { parentPort } from "../bridge.ts";
import { pageConfig } from "../config.ts";
import { startApp } from "./app.ts";
import type { AppText } from "./config.ts";

const root = document.getElementById("app");
const config = pageConfig<AppText>();
if (root !== null && config !== null) {
  startApp(config, root, parentPort(window));
}
