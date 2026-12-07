/**
 * The texts of a failed scan. Port of `ScanJob.format_error/1` and of the
 * messages of `Scanning`. The scan page shows them.
 */
import type { FailureReason } from "@isagentready/scan-runner/protocol";

/** `format_error({:fetch_failed, reason})`, and the URL refusal of `validate_scan_url/1`. */
export const failureMessage = (reason: FailureReason): string => {
  switch (reason) {
    case "nxdomain":
      return "Domain not found. Check if the URL is correct.";
    case "blocked_access":
      return "The site accepted the connection but never sent a response. This almost always means it actively blocks automated and AI-agent access (bot protection), so it can't be scanned.";
    case "timeout":
      return "Connection timed out. The site may be down or unreachable.";
    case "econnrefused":
      return "Connection refused. The site may be down or not accepting connections.";
    case "invalid_url":
      return "The website address is invalid. Check the URL and try again.";
    case "private_ip":
      return "Cannot scan local or private addresses";
    default: {
      const exhaustive: never = reason;
      return exhaustive;
    }
  }
};

/** The runner ran out of memory on the last attempt (exit 134 or 137). */
export const outOfMemoryMessage =
  "The page needs more memory than a scan may use, so it cannot be scanned.";

/** The scan ran longer than the deadline on each attempt. */
export const timedOutMessage = "The scan took too long and was stopped. Try again later.";

/** The scanner failed on each attempt. `format_error/1` for another reason. */
/** The failure text of a scan that waited the longest queue wait for a free scanner. */
export const busyMessage = "The scanner is busy. Try again later.";

export const crashedMessage = (reason: string): string => `Scan failed: ${reason}`;
