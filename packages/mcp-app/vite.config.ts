import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { BROWSER_TEST_FILES } from "../../tooling/config/browser-tests.ts";
import { mcpAppViews } from "./scripts/vite-plugin.ts";

export default defineConfig({
  // The tests import `src/views.json`.
  plugins: [mcpAppViews()],
  test: {
    root: fileURLToPath(new URL(".", import.meta.url)),
    include: ["test/**/*.test.ts"],
    exclude: [...BROWSER_TEST_FILES.mcpApp],
  },
});
