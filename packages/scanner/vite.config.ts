import { defineConfig } from "vite-plus";

export default defineConfig({
  // The scoring parity fixture is a gzip file that a test imports with `?inline`.
  assetsInclude: ["**/*.json.gz"],
  test: {
    include: ["test/**/*.test.ts"],
    passWithNoTests: true,
  },
});
