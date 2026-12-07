/**
 * Downloads Clash Display to the cache when it is absent, and writes
 * `packages/rendering/src/font-data.ts` (`font-data.ts` in this folder):
 *
 *     node tooling/rendering/embed-fonts.ts
 *
 * `pnpm install` runs it after `tooling/fonts/fetch-fonts.ts`.
 */
import { ensureClashDisplayForBuild } from "../fonts/clash-display.ts";
import { writeFontData } from "./font-data.ts";

const failure = await ensureClashDisplayForBuild();

if (failure === null) {
  writeFontData();
} else {
  console.error(failure);
  process.exitCode = 1;
}
