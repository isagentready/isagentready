/**
 * The progress update that the D1 state of a scan implies. The progress
 * Durable Object deletes its state one day after a terminal state, and a
 * publish can fail. Before a subscriber connects, the Worker publishes the
 * terminal state of a finished scan again, so the socket never shows a
 * finished scan as queued. The fold ignores it when the object has a
 * terminal state already.
 */
import type { QueryError } from "@isagentready/db/Errors";
import { PageScanning } from "@isagentready/db/PageScanning";
import type { ScanRow } from "@isagentready/db/Rows";
import { Scanning } from "@isagentready/db/Scanning";
import type { ProgressUpdate } from "@isagentready/scan-progress/messages";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { PageScansEnabled } from "./kind.ts";

type ProgressRow = Pick<ScanRow, "status" | "error_message">;

/** The site scan with this id, or else the page scan. */
export const progressScan = (
  scanId: string,
): Effect.Effect<Option.Option<ProgressRow>, QueryError, Scanning | PageScanning> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const scan: Option.Option<ProgressRow> = yield* scanning.getScan(scanId);
    if (Option.isSome(scan) || !(yield* PageScansEnabled)) {
      return scan;
    }
    const pageScanning = yield* PageScanning;
    return yield* pageScanning.getScan(scanId);
  });

export const terminalUpdate = (scan: ProgressRow): ProgressUpdate | undefined => {
  switch (scan.status) {
    case "completed":
      return { _tag: "Completed" };
    case "failed":
      return { _tag: "Failed", error: scan.error_message ?? "Scan failed." };
    case "canceled":
      return { _tag: "Canceled" };
    case "pending":
    case "running":
      return undefined;
    default: {
      const exhaustive: never = scan.status;
      return exhaustive;
    }
  }
};
