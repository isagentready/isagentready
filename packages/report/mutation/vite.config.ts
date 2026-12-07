import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

/**
 * The Vitest config of `fallow mutation`: the tests of the report package as
 * one project. The mutation runner cannot load the projects of the root config.
 */
export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  // The Elixir reference file is a brotli file that a test imports with `?inline`.
  assetsInclude: ["**/*.json.br"],
  test: {
    include: ["test/**/*.test.ts"],
  },
});
