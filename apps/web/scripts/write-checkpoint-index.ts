/**
 * Writes the checkpoint index of methodology 2027-01 into `apps/web/public/llms-full.txt`.
 *
 *     node apps/web/scripts/write-checkpoint-index.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withCheckpointIndex } from "./checkpoint-index.ts";

const file = join(dirname(fileURLToPath(import.meta.url)), "../public/llms-full.txt");
const next = withCheckpointIndex(readFileSync(file, "utf8"));
if (next === null) {
  process.exitCode = 1;
  process.stderr.write("llms-full.txt has no checkpoint index markers.\n");
} else {
  writeFileSync(file, next);
}
