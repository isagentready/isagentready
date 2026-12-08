import { defineConfig } from "vite-plus";
import { renderingFontData } from "../../tooling/fonts/vite-plugin.ts";

export default defineConfig({
  // The OG tests load the resvg WebAssembly file as a base64 `?inline` asset.
  assetsInclude: ["**/*.wasm"],
  // The report and OG tests import the font data of `packages/rendering`.
  plugins: [renderingFontData()],
  test: {
    include: ["test/**/*.test.ts"],
    passWithNoTests: true,
  },
});
