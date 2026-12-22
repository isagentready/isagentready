/**
 * Writes `src/views.json`:
 *
 *     node packages/mcp-app/scripts/build.ts
 *
 * `pnpm install` and `pnpm generate` run it.
 */
import { writeViews } from "./views.ts";

writeViews();
