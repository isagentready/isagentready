import { defineConfig } from "vite-plus";
import { clashDisplayFonts } from "./vite-plugin.ts";

export default defineConfig({
  // The tests read the files of the download cache.
  plugins: [clashDisplayFonts()],
  test: {
    include: ["test/**/*.test.ts"],
  },
});
