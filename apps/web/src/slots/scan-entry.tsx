/**
 * The scan form of the home and about pages. Owner: scan page. A port of `handle_scan_validate/2`
 * and `handle_scan_submit/2` of `ScanHelpers`.
 *
 * Without JavaScript the form posts `scan[url]` to `/:locale/scan`, and the server starts the
 * scan. With JavaScript the form checks the URL while the visitor types, starts the scan through a
 * server function and navigates to the scan page; a refused URL or the scan limit shows its
 * message under the field. A form with an `origin` reports an accepted scan to analytics.
 *
 * A URL with a path shows a line under the field: the site scan covers the whole site, and a text
 * button scans only the page. The button posts the form as a browser does, so its result is the
 * same as without JavaScript. The API gives the page only when it has page scans.
 */
import { ScanForm, type ScanFormProps } from "@isagentready/ui/features/scan-form";
import { m } from "@isagentready/i18n";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { scanStartError, scanUrlError } from "../pages/scan/copy.ts";
import { enteredPath } from "../pages/scan/paths.ts";
import { checkScanUrl, startScan } from "../pages/scan/server-functions.ts";
import { reportScanRequested, type ScanOrigin } from "../shell/analytics.tsx";
import type { ScanStart } from "../server/api-client.ts";
import type { ScanTargetCheck } from "@isagentready/scan-page/model";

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

/** How a path of this site differs from the page that the visitor sees. */
const pathChange = (path: string): "none" | "query" | "page" => {
  const { pathname, search } = new URL(path, window.location.href);
  if (pathname !== window.location.pathname) {
    return "page";
  }
  return search === window.location.search ? "none" : "query";
};

const formUrl = (form: HTMLFormElement): string => {
  const value = new FormData(form).get("scan[url]");
  return typeof value === "string" ? value : "";
};

/** What the form says about the URL in the field. */
type Feedback =
  | { readonly kind: "error"; readonly message: string }
  /** The URL has a path, and the scan covers the whole site of it. */
  | { readonly kind: "page"; readonly domain: string };

const errorFeedback = (message: string | null): Feedback | null =>
  message === null ? null : { kind: "error", message };

/** The feedback of a URL check. */
const checkFeedback = (check: ScanTargetCheck): Feedback | null => {
  if (!check.ok) {
    return errorFeedback(scanUrlError(check.message));
  }
  return check.page === undefined ? null : { kind: "page", domain: check.domain };
};

/** If the text in the field is still a URL with a path of the domain that the line names. */
const isPageOf = (url: string, domain: string): boolean =>
  /^(?:https?:\/\/)?(?:www\.)?([^/\\?#]+)\/[^?#]/i.exec(url.trim())?.[1]?.toLowerCase() === domain;

/** The button that scans only the page of the entered URL. Its name reaches the server. */
const pageButton = { name: "scan[target]", value: "page" } as const;

const isPageSubmit = (event: Event): boolean =>
  event instanceof SubmitEvent && event.submitter?.getAttribute("name") === pageButton.name;

/**
 * The line under the field of a URL with a path. The element is a live region that exists before
 * its text, so a screen reader reads the line when it appears.
 */
const PageHint = ({ domain }: { readonly domain: string | null }): ReactElement => (
  <p
    role="status"
    data-page-hint=""
    className={
      domain === null
        ? "sr-only"
        : "mt-2 flex w-full flex-wrap items-center gap-x-2 text-left text-sm leading-5 text-muted sm:px-5"
    }
  >
    {domain !== null && (
      <>
        <span className="min-w-0 hyphens-none wrap-anywhere">
          {m.web_we_scan_the_whole_site_domain_663f9a2a({ domain })}
        </span>
        <button
          type="submit"
          {...pageButton}
          className="min-h-6 cursor-pointer rounded-sm font-semibold text-primary underline decoration-1 underline-offset-4 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
        >
          {m.web_scan_only_this_page_5e4163d7()}
        </button>
      </>
    )}
  </p>
);

/** The wait after the last key before the URL check, as `phx-debounce`. */
const CHECK_DELAY_MS = 300;

export const ScanEntryForm = ({ locale, origin, ...rest }: ScanEntryFormProps): ReactElement => {
  const navigate = useNavigate();
  const router = useRouter();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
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
  /** Opens the page of a scan. The router keeps the data of a page when only the query changes. */
  const openScan = async (path: string): Promise<void> => {
    const change = pathChange(path);
    if (change !== "none") {
      await navigate({ href: path });
    }
    if (change !== "page") {
      await router.invalidate();
    }
  };
  const check = (url: string): void => {
    clearTimeout(timer.current);
    checkSeq.current += 1;
    const seq = checkSeq.current;
    // The button posts the text of the field, so the line must not name another site.
    setFeedback((shown) => (shown?.kind === "page" && !isPageOf(url, shown.domain) ? null : shown));
    if (url.trim() === "") {
      setFeedback(null);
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
            setFeedback(checkFeedback(result.data));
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
      error={feedback?.kind === "error" ? feedback.message : undefined}
      hint={<PageHint domain={feedback?.kind === "page" ? feedback.domain : null} />}
      submitting={submitting}
      onChange={(event) => check(formUrl(event.currentTarget))}
      onSubmit={(event) => {
        if (isPageSubmit(event.nativeEvent) && !submittingRef.current) {
          return;
        }
        event.preventDefault();
        if (submittingRef.current) {
          return;
        }
        clearTimeout(timer.current);
        checkSeq.current += 1;
        submittingRef.current = true;
        setSubmitting(true);
        setFeedback(null);
        void startScan({ data: { url: formUrl(event.currentTarget) } })
          .catch(() => ({ kind: "failed" as const }))
          .then((start) => {
            // A started scan and a scan in the cooldown have a domain: the visitor goes there.
            if ("domain" in start) {
              reportStart(origin, locale, start);
              if (!mounted.current) {
                return;
              }
              const target = enteredPath(locale, start.domain, start.page);
              void openScan(target)
                .catch(() => {
                  setFeedback(errorFeedback(scanStartError({ kind: "failed" })));
                })
                .finally(() => {
                  submittingRef.current = false;
                  setSubmitting(false);
                });
              return;
            }
            submittingRef.current = false;
            setSubmitting(false);
            setFeedback(errorFeedback(scanStartError(start)));
          });
      }}
    />
  );
};
