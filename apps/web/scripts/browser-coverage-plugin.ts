/**
 * Deploy-time Vite configuration for browser runtime coverage (docs/operations/fallow-cloud.md).
 *
 * Instrumentation and hidden source maps turn on only when the build environment opts in with
 * `FALLOW_BROWSER_COVERAGE` (`true` or `1`) and sets a publishable key (`fallow_pub_k1_`) and a
 * 40-hex commit SHA (`FALLOW_COMMIT_SHA`). Local development, unit tests, preview deploys, and
 * normal production deploys outside a timed measurement window stay uninstrumented.
 *
 * The plugin applies only to the Vite `client` environment during `build`, so the SSR Website
 * Worker bundle stays untouched, and emits `.assetsignore` with `*.map` so Cloudflare Workers
 * Assets never serves the hidden source maps publicly while `tools/deploy` uploads them to
 * Fallow Cloud.
 */
import { fallowCoveragePlugin, wrapCoveragePlugin } from "@fallow-cli/beacon/coverage-plugin";
import type { Plugin } from "vite-plus";

const PUBLISHABLE_KEY_PREFIX = "fallow_pub_k1_";
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/** Repository-relative path where compact mode writes the build-time coverage manifest. */
export const BROWSER_COVERAGE_MANIFEST_PATH = ".fallow/coverage-manifest.json";

/** The root of the repository as a POSIX path (deploy hosts run macOS or Linux). */
const repositoryRoot = decodeURIComponent(new URL("../../..", import.meta.url).pathname);

/**
 * Workspace client code covered by the browser beacon. Generated files and deploy-time modules
 * stay out, matching `tools/deploy/src/inventory.ts`.
 */
const BROWSER_COVERAGE_SCOPE = {
  include: [/^(?:apps|packages|lib)\//],
  exclude: [
    /^packages\/rendering\/src\/font-data\.ts$/,
    /^packages\/i18n\/src\/paraglide\//,
    /^apps\/web\/src\/routeTree\.gen\.ts$/,
    /^apps\/web\/scripts\//,
    /^apps\/web\/src\/server\//,
    /^apps\/web\/src\/Website\.ts$/,
    /^apps\/web\/src\/server\.ts$/,
  ],
};

const isBrowserCoverageOptedIn = (variables: NodeJS.ProcessEnv): boolean => {
  const flag = variables["FALLOW_BROWSER_COVERAGE"];
  return flag === "1" || flag === "true";
};

/** Whether the current build environment enables browser coverage instrumentation. */
export const isBrowserCoverageBuild = (variables: NodeJS.ProcessEnv): boolean =>
  isBrowserCoverageOptedIn(variables) &&
  (variables["FALLOW_BROWSER_INGEST_KEY"] ?? "").startsWith(PUBLISHABLE_KEY_PREFIX) &&
  COMMIT_SHA.test(variables["FALLOW_COMMIT_SHA"] ?? "");

/**
 * Vite plugin that instruments only the `client` production build in compact mode (function-only
 * array counters with an external coverage manifest written outside public assets).
 */
export const browserCoveragePlugin = (
  root: string = repositoryRoot,
  manifestPath: string = BROWSER_COVERAGE_MANIFEST_PATH,
): Plugin => {
  const base = fallowCoveragePlugin({
    root,
    mode: "compact",
    manifestPath,
    surface: "browser",
    environments: ["client"],
    ...BROWSER_COVERAGE_SCOPE,
  });
  const wrapped = wrapCoveragePlugin(base, {
    applyToEnvironment: (environment) => environment.name === "client",
  });
  return {
    ...wrapped,
    apply: "build",
  };
};

/** Emits `.assetsignore` in the client bundle so Cloudflare Workers Assets never serves `.map` files. */
const browserCoverageAssetsIgnorePlugin = (): Plugin => ({
  name: "isagentready:browser-coverage-assetsignore",
  apply: "build",
  applyToEnvironment: (environment) => environment.name === "client",
  generateBundle() {
    this.emitFile({
      type: "asset",
      fileName: ".assetsignore",
      source: "*.map\n",
    });
  },
});

/** Optional Vite plugins and client build settings for browser coverage. */
export const browserCoverageViteConfig = (
  variables: NodeJS.ProcessEnv = process.env,
): {
  readonly plugins: Array<Plugin>;
  readonly environments?: { readonly client: { readonly build: { readonly sourcemap: "hidden" } } };
} =>
  isBrowserCoverageBuild(variables)
    ? {
        plugins: [browserCoveragePlugin(), browserCoverageAssetsIgnorePlugin()],
        environments: { client: { build: { sourcemap: "hidden" } } },
      }
    : { plugins: [] };
