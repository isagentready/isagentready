import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

/**
 * The Vitest config of `fallow mutation`: the unit tests of the package as one
 * project. The mutation runner cannot load the projects of the root config.
 * The runtime test builds the source from disk, so it does not see a mutant.
 */
export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  test: {
    include: ["test/email-address.test.ts"],
  },
});
