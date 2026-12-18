import type { BenchmarkCheckpointRow } from "@isagentready/rankings-page/benchmark-model";

/**
 * The stable id of a checkpoint. A report of an older methodology has the number of the checkpoint
 * as its id, and the path of the checkpoint page ends with the stable id.
 */
export const stableIdOf = (row: Pick<BenchmarkCheckpointRow, "id" | "path">): string =>
  row.path?.split("/").at(-1) ?? row.id;
