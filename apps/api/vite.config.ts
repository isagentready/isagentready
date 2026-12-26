import { defineConfig } from "vite-plus";
import { mcpAppViews } from "../../packages/mcp-app/scripts/vite-plugin.ts";
import { BROWSER_TEST_FILES } from "../../tooling/config/browser-tests.ts";
import { renderingFontData } from "../../tooling/fonts/vite-plugin.ts";

export default defineConfig({
  // The OG tests load the resvg WebAssembly file as a base64 `?inline` asset.
  assetsInclude: ["**/*.wasm"],
  // The report and OG tests import the font data of `packages/rendering`. The MCP tests import the
  // views of `packages/mcp-app`.
  plugins: [renderingFontData(), mcpAppViews()],
  test: {
    include: ["test/**/*.test.ts"],
    exclude: [...BROWSER_TEST_FILES.api],
    passWithNoTests: true,
  },
});
