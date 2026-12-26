/**
 * Dedicated browser-unit lane for the 24 Playwright tests split out of the
 * default unit-test shards. Run with `pnpm test:browser`.
 */
import { fileURLToPath } from "node:url";
import { defineConfig, type UserConfig } from "vite-plus";
import apiConfig from "../../apps/api/vite.config.ts";
import webConfig from "../../apps/web/vite.config.ts";
import emailAddressConfig from "../../lib/email-address/vite.config.ts";
import mcpAppConfig from "../../packages/mcp-app/vite.config.ts";
import uiConfig from "../../packages/ui/vite.config.ts";
import { BROWSER_TEST_FILES } from "../../tooling/config/browser-tests.ts";

const repoPath = (relative: string): string =>
  fileURLToPath(new URL(`../../${relative}`, import.meta.url));

const browserProject = (
  base: UserConfig,
  relativeRoot: string,
  name: string,
  include: ReadonlyArray<string>,
): UserConfig => {
  const { test: _unitTest, ...viteSettings } = base;
  return {
    ...viteSettings,
    root: repoPath(relativeRoot),
    test: {
      name,
      include: [...include],
    },
  };
};

export default defineConfig({
  test: {
    projects: [
      browserProject(
        emailAddressConfig,
        "lib/email-address",
        "@isagentready/email-address (browser)",
        BROWSER_TEST_FILES.emailAddress,
      ),
      browserProject(
        mcpAppConfig,
        "packages/mcp-app",
        "@isagentready/mcp-app (browser)",
        BROWSER_TEST_FILES.mcpApp,
      ),
      browserProject(apiConfig, "apps/api", "@isagentready/api (browser)", BROWSER_TEST_FILES.api),
      browserProject(uiConfig, "packages/ui", "@isagentready/ui (browser)", BROWSER_TEST_FILES.ui),
      browserProject(webConfig, "apps/web", "@isagentready/web (browser)", BROWSER_TEST_FILES.web),
    ],
  },
});
