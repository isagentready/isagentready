import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { mcpAppViews } from "../../../packages/mcp-app/scripts/vite-plugin.ts";
import { renderingFontData } from "../../../tooling/fonts/vite-plugin.ts";

/**
 * The Vitest config of `fallow mutation`: the tests of the API as one project.
 * The mutation runner cannot load the projects of the root config.
 */
export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  // The same assets and plugins as `apps/api/vite.config.ts`.
  assetsInclude: ["**/*.wasm"],
  plugins: [renderingFontData(), mcpAppViews()],
  test: {
    include: ["test/**/*.test.ts"],
  },
});
