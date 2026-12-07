import mdx from "@mdx-js/rollup";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import remarkFrontmatter from "remark-frontmatter";
import remarkMdxFrontmatter from "remark-mdx-frontmatter";
import { defineConfig } from "vite-plus";
import { clashDisplayFonts } from "../../tooling/fonts/vite-plugin.ts";
import { frontMatterPlugin } from "./vite-front-matter.ts";

export default defineConfig({
  // The dev server answers the hosts of both sites, so a request with `Host: webmcpaudit.com`
  // shows the second site locally.
  server: { allowedHosts: ["isagentready.com", "webmcpaudit.com"] },
  plugins: [
    // The CSS of the design system reads Clash Display from the download cache. The build stops
    // when the files are absent and cannot be downloaded.
    clashDisplayFonts(),
    // The blog posts are MDX files with front matter. The plugin exports the front matter as `frontmatter`.
    // `?frontmatter` imports give the metadata of a post without its body.
    frontMatterPlugin(),
    { enforce: "pre", ...mdx({ remarkPlugins: [remarkFrontmatter, remarkMdxFrontmatter] }) },
    tailwindcss(),
    tanstackStart(),
    viteReact({ include: /\.(mdx|tsx|ts)$/ }),
  ],
  test: {
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});
