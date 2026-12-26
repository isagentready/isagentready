import mdx from "@mdx-js/rollup";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import remarkFrontmatter from "remark-frontmatter";
import remarkMdxFrontmatter from "remark-mdx-frontmatter";
import { defineConfig } from "vite-plus";
import { browserCoverageViteConfig } from "./scripts/browser-coverage-plugin.ts";
import { frontMatterPlugin } from "./vite-front-matter.ts";
import { BROWSER_TEST_FILES } from "../../tooling/config/browser-tests.ts";

const browserCoverage = browserCoverageViteConfig();

export default defineConfig({
  // The dev server answers the hosts of both sites, so a request with `Host: webmcpaudit.com`
  // shows the second site locally.
  server: { allowedHosts: ["isagentready.com", "webmcpaudit.com"] },
  ...(browserCoverage.environments === undefined
    ? {}
    : { environments: browserCoverage.environments }),
  plugins: [
    // The blog posts are MDX files with front matter. The plugin exports the front matter as `frontmatter`.
    // `?frontmatter` imports give the metadata of a post without its body.
    frontMatterPlugin(),
    { enforce: "pre", ...mdx({ remarkPlugins: [remarkFrontmatter, remarkMdxFrontmatter] }) },
    tailwindcss(),
    tanstackStart(),
    // Browser coverage runs after TanStack Start splits routes so coverage helpers are never
    // re-exported across `?tsr-shared` boundaries.
    ...browserCoverage.plugins,
    viteReact({ include: /\.(mdx|tsx|ts)$/ }),
  ],
  test: {
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
    exclude: [...BROWSER_TEST_FILES.web],
  },
});
