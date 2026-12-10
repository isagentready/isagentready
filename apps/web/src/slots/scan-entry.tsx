/**
 * The scan form of the home and about pages. Owner: scan page. A port of `handle_scan_validate/2`
 * and `handle_scan_submit/2` of `ScanHelpers`.
 *
 * Without JavaScript the form posts `scan[url]` to `/:locale/scan`, and the server starts the
 * scan. With JavaScript the form checks the URL while the visitor types, starts the scan through a
 * server function and navigates to the scan page; a refused URL or the scan limit shows its
 * message under the field. A form with an `origin` reports an accepted scan to analytics.
 */
import { ScanForm, type ScanFormProps } from "@isagentready/ui/features/scan-form";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { scanStartError, scanUrlError } from "../pages/scan/copy.ts";
import { latestPath } from "../pages/scan/paths.ts";
import { checkScanUrl, startScan } from "../pages/scan/server-functions.ts";
import { reportScanRequested, type ScanOrigin } from "../shell/analytics.tsx";
import type { ScanStart } from "../server/api-client.ts";

type ScanEntryFormProps = Omit<
  ScanFormProps,
  "action" | "method" | "name" | "onSubmit" | "error" | "submitting"
> & {
  readonly locale: string;
  /** The page of the form for the `Scan requested` event. Without it, the form sends no event. */
  readonly origin?: ScanOrigin | undefined;
};

/** Sends the `Scan requested` event of an accepted scan. A refused start sends nothing. */
const reportStart = (origin: ScanOrigin | undefined, locale: string, start: ScanStart): void => {
  if (origin === undefined) {
    return;
  }
  if (start.kind === "started") {
    reportScanRequested(origin, locale, start.scanId, start.created ? "created" : "active");
  } else if (start.kind === "cooldown" && start.scanId !== null) {
    reportScanRequested(origin, locale, start.scanId, "cooldown");
  }
};

const formUrl = (form: HTMLFormElement): string => {
  const value = new FormData(form).get("scan[url]");
  return typeof value === "string" ? value : "";
};

/** The wait after the last key before the URL check, as `phx-debounce`. */
const CHECK_DELAY_MS = 300;

export const ScanEntryForm = ({ locale, origin, ...rest }: ScanEntryFormProps): ReactElement => {
  const navigate = useNavigate();
  const router = useRouter();
  const [error, setError] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const checkSeq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A visitor can leave the page while the scan starts. Then the form must not open the report.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);
  const check = (url: string): void => {
    clearTimeout(timer.current);
    checkSeq.current += 1;
    const seq = checkSeq.current;
    if (url.trim() === "") {
      setError(undefined);
      return;
    }
    timer.current = setTimeout(() => {
      void checkScanUrl({ data: { url } })
        .catch(() => null)
        .then((result) => {
          if (checkSeq.current !== seq || result === null) {
            return;
          }
          if (result.ok) {
            setError(result.data.ok ? undefined : scanUrlError(result.data.message));
          }
        });
    }, CHECK_DELAY_MS);
  };
  return (
    <ScanForm
      {...rest}
      action={`/${locale}/scan`}
      method="post"
      name="scan[url]"
      error={error}
      submitting={submitting}
      onChange={(event) => check(formUrl(event.currentTarget))}
      onSubmit={(event) => {
        event.preventDefault();
        if (submittingRef.current) {
          return;
        }
        clearTimeout(timer.current);
        checkSeq.current += 1;
        submittingRef.current = true;
        setSubmitting(true);
        setError(undefined);
        void startScan({ data: { url: formUrl(event.currentTarget) } })
          .catch(() => ({ kind: "failed" as const }))
          .then((start) => {
            // A started scan and a scan in the cooldown have a domain: the visitor goes there.
            if ("domain" in start) {
              reportStart(origin, locale, start);
              if (!mounted.current) {
                return;
              }
              const target = latestPath(locale, start.domain);
              const transition =
                typeof window !== "undefined" && window.location.pathname === target
                  ? router.invalidate()
                  : navigate({ href: target });
              void transition
                .catch(() => {
                  setError(scanStartError({ kind: "failed" }) ?? undefined);
                })
                .finally(() => {
                  submittingRef.current = false;
                  setSubmitting(false);
                });
              return;
            }
            submittingRef.current = false;
            setSubmitting(false);
            setError(scanStartError(start) ?? undefined);
          });
      }}
    />
  );
};
