import { defineConfig } from "vite-plus";
import { renderingFontData } from "../../tooling/fonts/vite-plugin.ts";

export default defineConfig({
  // The OG test loads the resvg WebAssembly file as a base64 `?inline` asset.
  assetsInclude: ["**/*.wasm"],
  // The tests import `src/font-data.ts`.
  plugins: [renderingFontData()],
  test: {
    include: ["test/**/*.test.ts"],
  },
});
