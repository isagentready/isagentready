import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { BROWSER_TEST_FILES } from "../../tooling/config/browser-tests.ts";

export default defineConfig({
  plugins: [viteReact()],
  test: {
    include: ["test/**/*.test.ts", "test/**/*.test.tsx", "src/**/*.test.ts"],
    exclude: [...BROWSER_TEST_FILES.ui],
  },
});
