/**
 * A Vite plugin that writes `src/views.json` before a test run, when the file
 * is absent or old. Use it in each project that imports the views.
 */
import type { Plugin } from "vite-plus";
import { writeViews } from "./views.ts";

export const mcpAppViews = (): Plugin => ({
  name: "isagentready-mcp-app-views",
  buildStart: () => {
    writeViews();
  },
});
