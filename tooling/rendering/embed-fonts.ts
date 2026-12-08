/**
 * Writes `packages/rendering/src/font-data.ts` (`font-data.ts` in this folder) from the font files
 * in `packages/rendering/fonts/`:
 *
 *     node tooling/rendering/embed-fonts.ts
 *
 * `pnpm install` and `pnpm generate` run it.
 */
import { writeFontData } from "./font-data.ts";

writeFontData();
