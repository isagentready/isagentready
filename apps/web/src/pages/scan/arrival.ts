/** A scan that ends while the visitor watches: the end state, the reload and the focus. */
import { m } from "@isagentready/i18n";
import type { ScanPhase } from "@isagentready/scan-progress/client";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

/** The text of the live region when a scan ends while the visitor watches. */
export const arrivalText = (phase: ScanPhase | null): string => {
  switch (phase) {
    case "completed":
      return m.web_the_result_is_ready_14b2096c();
    case "failed":
      return m.web_scan_failed_afb22a17();
    case "canceled":
      return m.default_scan_canceled_8de1a53d();
    default:
      return "";
  }
};

export const useArrival = (scan: {
  readonly id: string;
  readonly status: string;
}): {
  readonly arrival: ScanPhase | null;
  readonly reload: () => void;
  readonly onTerminal: (phase: ScanPhase) => void;
} => {
  const router = useRouter();
  const [arrival, setArrival] = useState<ScanPhase | null>(null);
  const reload = (): void => {
    void router.invalidate();
  };
  const { id, status } = scan;
  useEffect(() => {
    if (arrival === "completed" && status === "completed") {
      document.getElementById("result-heading")?.focus();
    }
  }, [arrival, status, id]);
  return {
    arrival,
    reload,
    onTerminal: (phase) => {
      setArrival(phase);
      reload();
    },
  };
};
