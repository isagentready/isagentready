/** The script of the scorecard. `scripts/views.ts` puts it into the HTML of the view. */
import { parentPort } from "../bridge.ts";
import { pageConfig } from "../config.ts";
import type { CardText } from "./config.ts";
import { startScorecard } from "./view.ts";

const root = document.getElementById("card");
const config = pageConfig<CardText>();
if (root !== null && config !== null) {
  startScorecard(config, root, parentPort(window));
}
