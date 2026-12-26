import { effectNative, strict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "vite-plus";

/** The rules of the effect-native preset that propose an Effect API in place of a platform API. */
const effectApiRulesOff = {
  "effecttsgo/async-function": "off",
  "effecttsgo/crypto-random-uuid": "off",
  "effecttsgo/global-console": "off",
  "effecttsgo/global-date": "off",
  "effecttsgo/global-fetch": "off",
  "effecttsgo/global-json": "off",
  "effecttsgo/global-random": "off",
  "effecttsgo/global-timers": "off",
  "effecttsgo/new-promise": "off",
  "effecttsgo/node-builtin-import": "off",
  "effecttsgo/prefer-effect-array": "off",
  "effecttsgo/prefer-effect-record": "off",
  "effecttsgo/prefer-effect-string": "off",
  "effecttsgo/process-env": "off",
} as const;

const testFiles = ["**/*.test.ts", "**/*.test.tsx", "**/test/**"];

/**
 * Generated methodology data and outbound transport test fixtures. The formatter and linter do not
 * rewrite these files.
 */
const generatedOrFixturePaths = [
  "priv/**",
  // Synthetic recordings of the outbound transport.
  "lib/outbound-transport/test/recordings/**",
];

/**
 * Static public assets and the generated OpenAPI contract. The formatter and linter do not rewrite
 * them, so a diff shows only real changes.
 */
const copiedPaths = ["apps/web/public/**", "apps/api/contract/openapi.json"];

/** Prose follows docs/writing-style.md. The formatter does not rewrap it. */
const prosePaths = ["**/*.md"];

/** Scripts write these files. A new run of the script replaces them. */
const writtenPaths = [
  "packages/i18n/catalog/**",
  "packages/*/test/fixtures/**/*.json",
  // Vitest file snapshots written by packages/scanner/test/golden-2027-01.test.ts.
  "packages/scanner/test/golden/**/*.json",
  // Blog posts follow hand-wrapped markdown prose; the formatter must not reflow them.
  "apps/web/content/**",
  // Committed WebMCP tool definitions JSON; keep its existing formatting.
  "apps/web/src/shell/web-mcp-tools.json",
  // Committed contact and privacy page copy JSON; keep its existing formatting.
  "apps/web/src/pages/page-copy.json",
];

export default defineConfig({
  fmt: {
    ignorePatterns: [
      ...generatedOrFixturePaths,
      ...prosePaths,
      ...writtenPaths,
      ...copiedPaths,
      "apps/web/src/routeTree.gen.ts",
    ],
  },
  lint: {
    extends: [strict, effectNative],
    jsPlugins: ["./tooling/oxlint/isagentready.ts"],
    plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "react", "effecttsgo"],
    categories: { correctness: "error" },
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      "typescript/no-explicit-any": "error",
      "typescript/explicit-module-boundary-types": "error",
      "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      "isagentready/no-throw": "error",
      "isagentready/no-try-catch": "error",
      "isagentready/no-raw-cause-log": "error",
      "isagentready/no-version-equality": "error",
      "effecttsgo/prefer-schema-tagged-error": "error",
      "func-style": ["error", "expression"],
      "import/no-default-export": "error",
      // Effect 4 marks HttpApi, Workflow, SQL and SecureRandom as unstable. Version bumps show breakage.
      "effecttsgo/unstable-api-usage": "off",
      // Schema classes differ by their fields and their `_tag`. A brand on each class adds no safety.
      "effecttsgo/schema-class-missing-brand": "off",
    },
    ignorePatterns: [...generatedOrFixturePaths, ...copiedPaths, "apps/web/src/routeTree.gen.ts"],
    overrides: [
      {
        // Alchemy loads a Worker or a container program from its default export.
        // Vite+ loads its config, and oxlint loads a plugin, the same way.
        // Storybook loads the metadata of a story file, and its own config, from the default export.
        // commitlint loads its config from the default export.
        files: [
          "commitlint.config.mjs",
          "packages/ui/stories/**/*.stories.tsx",
          "packages/ui/.storybook/*.ts",
          "packages/ui/.storybook/*.tsx",
          "packages/ui/src/styles/*.ts",
          "alchemy.run.ts",
          "**/vite.config.ts",
          "apps/api/src/worker.ts",
          "apps/web/src/server.ts",
          "apps/scan-runner/src/runtime.ts",
          "apps/scan-runner/src/auditRuntime.ts",
          "apps/scan-runner/src/toolRuntime.ts",
          "apps/scan-runner/src/outboundRuntime.ts",
          "test/stack/d1/D1Relay.ts",
          "tooling/oxlint/*.ts",
        ],
        rules: { "import/no-default-export": "off" },
      },
      {
        // The stack file and the container program read the process environment before the
        // Effect runtime starts.
        files: [
          "alchemy.run.ts",
          "apps/scan-runner/src/runtime.ts",
          "apps/scan-runner/src/auditRuntime.ts",
          "apps/scan-runner/src/toolRuntime.ts",
          "apps/scan-runner/src/outboundRuntime.ts",
        ],
        rules: { "effecttsgo/process-env": "off" },
      },
      {
        // TanStack Start server functions and route loaders are Promise-based.
        files: ["apps/web/src/**"],
        rules: { "effecttsgo/async-function": "off" },
      },
      {
        // The routes and the shell of the web app run in the browser too. The migration plan keeps
        // Effect out of the browser bundle, so the rules that propose an Effect API do not apply.
        files: [
          "apps/web/src/**",
          "apps/web/test/**",
          "apps/web/scripts/**",
          "apps/web/vite-front-matter.ts",
          "apps/web/italic-usage.ts",
          "tooling/rendering/**",
          "tooling/fonts/**",
        ],
        rules: effectApiRulesOff,
      },
      {
        // The migration plan keeps Effect out of the browser bundle. The design system and the
        // messages use no Effect, so the rules that propose an Effect API do not apply. The
        // rules for code inside an Effect (`*-in-effect`) stay on.
        files: ["packages/ui/**", "packages/i18n/**"],
        rules: effectApiRulesOff,
      },
      {
        // The progress client runs in the browser bundle of a page and imports no Effect.
        files: [
          "packages/scan-progress/src/client.ts",
          "packages/scan-progress/test/client.test.ts",
        ],
        rules: effectApiRulesOff,
      },
      {
        // The views of the MCP App run in the iframe of a host and import no Effect. The build
        // script, the fake host and the tests share their code.
        files: ["packages/mcp-app/**"],
        rules: {
          ...effectApiRulesOff,
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["effect", "effect/*"],
                  message: "The browser bundle imports no Effect.",
                },
              ],
            },
          ],
        },
      },
      {
        // The parameters of the rankings pages build the links in the browser bundle, so the
        // module imports no Effect.
        files: [
          "packages/rankings-page/src/params.ts",
          "packages/rankings-page/test/params.test.ts",
        ],
        rules: effectApiRulesOff,
      },
      {
        files: ["packages/rankings-page/src/params.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["effect", "effect/*", "@effect/*"],
                  message: "The browser bundle imports no Effect.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["packages/scan-progress/src/client.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["effect", "effect/*", "@effect/*"],
                  message: "The browser client imports no Effect.",
                },
              ],
            },
          ],
        },
      },
      {
        // The scanner runs in Workers and in Node. It uses no Node built-in module or global.
        files: ["packages/scanner/src/**"],
        rules: {
          "import/no-nodejs-modules": "error",
          "no-restricted-globals": ["error", "Buffer", "process", "global"],
        },
      },
      {
        // The monitoring domain runs in Workers: no Node built-in module or global.
        files: ["packages/monitoring/src/**"],
        rules: {
          "import/no-nodejs-modules": "error",
          "no-restricted-globals": ["error", "Buffer", "process", "global"],
        },
      },
      {
        // The report package runs in the Worker and in server-rendered pages: no Node built-in
        // module or global.
        files: ["packages/report/src/**"],
        rules: {
          "import/no-nodejs-modules": "error",
          "no-restricted-globals": ["error", "Buffer", "process", "global"],
        },
      },
      {
        // The rendering package runs in the Worker: no Node built-in module or global.
        files: ["packages/rendering/src/**"],
        rules: {
          "import/no-nodejs-modules": "error",
          "no-restricted-globals": ["error", "Buffer", "process", "global"],
        },
      },
      {
        // The e-mail key runs in Workers, Node and the browser: no Node built-in module or global.
        files: ["lib/email-address/src/**"],
        rules: {
          "import/no-nodejs-modules": "error",
          "no-restricted-globals": ["error", "Buffer", "process", "global"],
        },
      },
      {
        // This test starts workerd and Chromium as processes and drives them with
        // their own Promise APIs, so the rules that propose an Effect API do not apply.
        files: ["lib/email-address/test/runtimes.test.ts"],
        rules: effectApiRulesOff,
      },
      {
        // Bombadil runs the UI property specification in its own runtime, and runs each
        // extractor in the page. The specification imports only Bombadil, not Effect.
        files: ["test/stack/ui-properties/spec/**"],
        rules: effectApiRulesOff,
      },
      {
        // Single owner of methodology version generation lookups.
        files: ["packages/scanner/src/version-generation.ts"],
        rules: { "isagentready/no-version-equality": "off" },
      },
      {
        // The Alchemy test harness types the errors of its HTTP helpers as `unknown`.
        // Tests may assert on or compare specific methodology versions directly.
        files: testFiles,
        rules: {
          "effecttsgo/any-unknown-in-error-context": "off",
          "isagentready/no-version-equality": "off",
        },
      },
    ],
  },
  test: {
    tags: [
      {
        name: "scaling",
        description: "Wall-clock linear-time scaling benchmarks",
        timeout: 60_000,
      },
    ],
    projects: [
      "lib/*/vite.config.ts",
      "packages/*/vite.config.ts",
      "apps/*/vite.config.ts",
      "tools/*/vite.config.ts",
      "tooling/fonts/vite.config.ts",
      "tooling/config/vite.config.ts",
      "tooling/content-check/vite.config.ts",
      "tooling/oxlint/vite.config.ts",
      "tooling/patches/vite.config.ts",
      "test/stack/support/vite.config.ts",
    ],
  },
});
