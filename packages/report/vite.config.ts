import { defineConfig } from "vite-plus";

export default defineConfig({
  // The Elixir reference file is a brotli file that a test imports with `?inline`.
  assetsInclude: ["**/*.json.br"],
  test: {
    include: ["test/**/*.test.ts"],
    passWithNoTests: true,
  },
});
