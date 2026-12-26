/**
 * Dedicated browser-unit lane for the Chromium-backed Playwright unit tests
 * split out of the default unit-test shards. Run with `pnpm test:browser`.
 */
import * as Effect from "effect/Effect";
import { fileURLToPath } from "node:url";
import { defineConfig, type UserConfig } from "vite-plus";
import apiConfig from "../../apps/api/vite.config.ts";
import webConfig from "../../apps/web/vite.config.ts";
import emailAddressConfig from "../../lib/email-address/vite.config.ts";
import mcpAppConfig from "../../packages/mcp-app/vite.config.ts";
import uiConfig from "../../packages/ui/vite.config.ts";
import { BROWSER_TEST_FILES } from "../../tooling/config/browser-tests.ts";
import { parallelLaneConfig } from "../stack/lane.ts";
import { ISOLATE_CWD_SETUP } from "../stack/support/isolateCwd.ts";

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

const stackSupportRoot = repoPath("test/stack/support");

export default defineConfig(() =>
  Effect.runPromise(
    Effect.map(
      parallelLaneConfig(stackSupportRoot, {
        files: [...BROWSER_TEST_FILES.stackSupport],
        maxWorkers: 1,
        testTimeout: 30_000,
        hookTimeout: 30_000,
        setupFiles: [ISOLATE_CWD_SETUP],
        env: (lane) => lane,
      }),
      ({ test: { pool, projects } }) => ({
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
            browserProject(
              apiConfig,
              "apps/api",
              "@isagentready/api (browser)",
              BROWSER_TEST_FILES.api,
            ),
            browserProject(
              uiConfig,
              "packages/ui",
              "@isagentready/ui (browser)",
              BROWSER_TEST_FILES.ui,
            ),
            browserProject(
              webConfig,
              "apps/web",
              "@isagentready/web (browser)",
              BROWSER_TEST_FILES.web,
            ),
            {
              root: stackSupportRoot,
              test: {
                ...projects[0]?.test,
                name: "stack-support (browser)",
                include: [...BROWSER_TEST_FILES.stackSupport],
                root: stackSupportRoot,
                pool,
              },
            },
          ],
        },
      }),
    ),
  ),
);
