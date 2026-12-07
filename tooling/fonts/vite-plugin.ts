/**
 * A Vite plugin that makes sure the Clash Display files are in the cache before a build, a dev
 * server or a test run starts. When the files are current, it does no download. When the download
 * fails or a hash differs, the build stops with the message of `describeError`, so no page shows
 * another font.
 *
 * With `fontData: true`, it also writes `packages/rendering/src/font-data.ts` when that module is
 * absent or old. Use it in each project that imports the rendering package.
 */
import type { Plugin } from "vite-plus";
import { writeFontData } from "../rendering/font-data.ts";
import { ensureClashDisplayForBuild } from "./clash-display.ts";

/** Fills the cache and, when asked, writes the font data. Gives the failure message or `null`. */
const prepare = async (fontData: boolean): Promise<string | null> => {
  const failure = await ensureClashDisplayForBuild();
  if (failure === null && fontData) {
    writeFontData();
  }
  return failure;
};

export const clashDisplayFonts = (options?: { readonly fontData?: boolean }): Plugin => {
  let pending: Promise<string | null> | undefined;
  return {
    name: "isagentready-clash-display-fonts",
    // A function expression, not an arrow function: Vite gives the plugin context as `this`.
    buildStart: async function () {
      pending ??= prepare(options?.fontData === true);
      const failure = await pending;
      if (failure !== null) {
        this.error(failure);
      }
    },
  };
};
