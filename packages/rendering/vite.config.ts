import { defineConfig } from "vite-plus";
import { clashDisplayFonts } from "../../tooling/fonts/vite-plugin.ts";

export default defineConfig({
  // The OG test loads the resvg WebAssembly file as a base64 `?inline` asset.
  assetsInclude: ["**/*.wasm"],
  // The tests read Clash Display from the download cache and import `src/font-data.ts`.
  plugins: [clashDisplayFonts({ fontData: true })],
  test: {
    include: ["test/**/*.test.ts"],
  },
});
