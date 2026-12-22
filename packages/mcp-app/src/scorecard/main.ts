/** The script of the scorecard. `scripts/views.ts` puts it into the HTML of the view. */
import { parentPort } from "../bridge.ts";
import { isFields } from "../values.ts";
import type { ScorecardConfig } from "./config.ts";
import { startScorecard } from "./view.ts";

/** The Worker writes the config, so a check of its two parts is enough. */
const isConfig = (value: unknown): value is ScorecardConfig =>
  isFields(value) && typeof value["base"] === "string" && isFields(value["copy"]);

const root = document.getElementById("card");
const config: unknown = JSON.parse(document.getElementById("view-config")?.textContent ?? "null");
if (root !== null && isConfig(config)) {
  startScorecard(config, root, parentPort(window));
}
