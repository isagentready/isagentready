/**
 * The Chromium-backed unit tests that launch Playwright. Excluded from the fast
 * unit-test shards and run in a dedicated browser-unit Vitest lane
 * (`test/browser-unit/vite.config.ts`) so unit shards skip Playwright setup.
 */
export const BROWSER_TEST_FILES = {
  api: ["test/mcp-scorecard-v2.test.ts"],
  emailAddress: ["test/runtimes.test.ts"],
  mcpApp: ["test/app-browser.test.ts", "test/fake-host.test.ts"],
  stackSupport: ["test/node-network.test.ts"],
  ui: [
    "test/card-outlines.test.ts",
    "test/company-badge-domain.test.tsx",
    "test/comparison-radar-edge.test.ts",
    "test/empty-state-wrap.test.tsx",
    "test/footer-wrap.test.tsx",
    "test/form-control-borders.test.tsx",
    "test/inline-code-wrap.test.tsx",
    "test/platform-tab-highlight.test.tsx",
    "test/scan-breadcrumb-fit.test.tsx",
    "test/segmented-bar-label-contrast.test.ts",
    "test/text-fit.test.tsx",
  ],
  web: [
    "test/checkpoint-evidence-layout.test.tsx",
    "test/home-stages-fit.test.tsx",
    "test/hydration-history-browser.test.ts",
    "test/hydration-history-sequences.test.ts",
    "test/monitoring-email-wrap.test.tsx",
    "test/monitoring-wash.test.tsx",
    "test/narrow-and-focus-browser.test.tsx",
    "test/page-start-browser.test.ts",
    "test/scroll-restoration-browser.test.ts",
    "test/theme-transition.test.ts",
  ],
} as const;
