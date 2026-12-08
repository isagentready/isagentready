/**
 * A Vite plugin that writes `packages/rendering/src/font-data.ts` before a build, a dev server or a
 * test run, when that module is absent or old. Use it in each project that imports the rendering
 * package. The module is generated, so Git ignores it.
 */
import type { Plugin } from "vite-plus";
import { writeFontData } from "../rendering/font-data.ts";

export const renderingFontData = (): Plugin => {
  let written = false;
  return {
    name: "isagentready-rendering-font-data",
    buildStart: () => {
      if (!written) {
        writeFontData();
        written = true;
      }
    },
  };
};
