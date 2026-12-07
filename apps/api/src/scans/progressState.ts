/**
 * The progress update that the D1 state of a scan implies. The progress
 * Durable Object deletes its state one day after a terminal state, and a
 * publish can fail. Before a subscriber connects, the Worker publishes the
 * terminal state of a finished scan again, so the socket never shows a
 * finished scan as queued. The fold ignores it when the object has a
 * terminal state already.
 */
import type { ScanRow } from "@isagentready/db/Rows";
import type { ProgressUpdate } from "@isagentready/scan-progress/messages";

export const terminalUpdate = (scan: ScanRow): ProgressUpdate | undefined => {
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
