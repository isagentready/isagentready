/**
 * Copies the static files of the Phoenix application (`priv/static`) to `apps/web/public`.
 * Phoenix keeps the source until the cutover. Run this script after a change of one of the files:
 *
 *     node apps/web/scripts/sync-static.ts
 *
 * The unit test `test/static-files.test.ts` fails when a copy differs from its source. The files of
 * `ownedFiles` (the llms files of methodology 2027-01) are not copies.
 */
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { phoenixFiles } from "./static-files.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

for (const file of phoenixFiles) {
  const target = join(root, "apps/web/public", file);
  mkdirSync(dirname(target), { recursive: true });
  cpSync(join(root, "priv/static", file), target);
}
