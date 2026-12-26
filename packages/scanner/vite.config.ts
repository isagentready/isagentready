import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    tags: [{ name: "scaling", timeout: 60_000 }],
    include: ["test/**/*.test.ts"],
    passWithNoTests: true,
  },
});
