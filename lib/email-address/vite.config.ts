import { defineConfig } from "vite-plus";
import { BROWSER_TEST_FILES } from "../../tooling/config/browser-tests.ts";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: [...BROWSER_TEST_FILES.emailAddress],
  },
});
