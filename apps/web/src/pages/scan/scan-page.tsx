/**
 * The scan page: the state of the view model selects the view, as `compute_view_state/1` of
 * `ScanLive`. A completed scan renders on the server with its complete result. A scan that is
 * pending or running follows its progress in the browser; when it ends, the router loads the page
 * data again, so the browser shows the same HTML that the server renders.
 */
import { m } from "@isagentready/i18n";
import type { ScanPage, ScanPageModel } from "@isagentready/scan-page/model";
import type { ScanPhase } from "@isagentready/scan-progress/client";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Callout } from "@isagentready/ui/atoms/callout";
import { Flash } from "@isagentready/ui/core/flash";
import { useRouter } from "@tanstack/react-router";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { scanLimitText } from "./copy.ts";
import { FailedView } from "./failed-view.tsx";
import type { LeadFormState } from "./lead-form.tsx";
import { latestPath, scanUrl, type ScanPageSite } from "./paths.ts";
import { CompletedResult } from "./result-view.tsx";
import { startScan } from "./server-functions.ts";
import type { PageFailure } from "./route-data.ts";
import { FailureView, MissingView, ScanFormView, ScanningView } from "./state-views.tsx";

/** A notice after a rescan that started no scan. */
type RescanNotice =
  | { readonly kind: "recent" }
  | { readonly kind: "limit"; readonly retryAfterSeconds: number }
  | { readonly kind: "error" };

/** The outcome of a form post without JavaScript that the page renders. */
export type ScanPost =
  | { readonly kind: "form"; readonly value: string; readonly error: string }
  | { readonly kind: "rescan"; readonly notice: RescanNotice }
  | { readonly kind: "lead"; readonly state: LeadFormState };

const noticeText = (notice: RescanNotice): string => {
  switch (notice.kind) {
    case "recent":
      return m.default_this_site_was_scanned_recently_try_a3b05910();
    case "limit":
      return scanLimitText(notice.retryAfterSeconds);
    case "error":
      return m.default_could_not_start_scan_please_try_97dd34f3();
    default: {
      const exhaustive: never = notice;
      return exhaustive;
    }
  }
};

const RescanFlash = ({
  notice,
  onDismiss,
}: {
  readonly notice: RescanNotice;
  readonly onDismiss: () => void;
}): ReactElement => (
  <Flash
    inline
    kind={notice.kind === "recent" ? "info" : "error"}
    data-rescan-notice={notice.kind}
    className="mb-6"
    onClear={onDismiss}
  >
    {noticeText(notice)}
  </Flash>
);

/** `handle_event("rescan", ...)` with JavaScript: the notice, or a load of the new scan. */
const useRescan = (
  domain: string,
  onStarted: () => void,
): {
  readonly notice: RescanNotice | null;
  readonly clear: () => void;
  readonly onSubmit: (event: FormEvent<HTMLElement>) => void;
} => {
  const [state, setState] = useState<{
    readonly domain: string;
    readonly notice: RescanNotice;
  } | null>(null);
  const activeDomain = useRef(domain);
  useEffect(() => {
    activeDomain.current = domain;
  }, [domain]);
  const pendingDomain = useRef<string | null>(null);
  const notice = state !== null && state.domain === domain ? state.notice : null;
  const clear = (): void => {
    setState(null);
  };
  const onSubmit = (event: FormEvent<HTMLElement>): void => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.hasAttribute("data-rescan-form")) {
      return;
    }
    event.preventDefault();
    if (pendingDomain.current === domain) {
      return;
    }
    pendingDomain.current = domain;
    const submittedDomain = domain;
    void startScan({ data: { url: submittedDomain } })
      .catch(() => ({ kind: "failed" as const }))
      .then((start) => {
        if (pendingDomain.current === submittedDomain) {
          pendingDomain.current = null;
        }
        if (activeDomain.current !== submittedDomain) {
          return;
        }
        switch (start.kind) {
          case "started":
            setState(null);
            onStarted();
            return;
          case "cooldown":
            setState({ domain: submittedDomain, notice: { kind: "recent" } });
            return;
          case "rate-limited":
            setState({
              domain: submittedDomain,
              notice: { kind: "limit", retryAfterSeconds: start.retryAfterSeconds },
            });
            return;
          default:
            setState({ domain: submittedDomain, notice: { kind: "error" } });
        }
      });
  };
  return { notice, clear, onSubmit };
};

type ScanPageViewProps = {
  readonly model: ScanPageModel;
  readonly locale: string;
  readonly site: ScanPageSite;
  readonly post: ScanPost | null;
  /** The API call of the page failed. The page says so, never "Scan Not Found". */
  readonly failure?: PageFailure | null | undefined;
};

/** The text of the live region when a scan ends while the visitor watches. */
const arrivalText = (phase: ScanPhase | null): string => {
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

/** A scan that ends while the visitor watches: the end state, the reload and the focus. */
const useArrival = (
  page: ScanPage,
): {
  readonly arrival: ScanPhase | null;
  readonly reload: () => void;
  readonly onTerminal: (phase: ScanPhase) => void;
} => {
  const router = useRouter();
  const [arrival, setArrival] = useState<ScanPhase | null>(null);
  const reload = (): void => {
    void router.invalidate();
  };
  const status = page.scan.status;
  useEffect(() => {
    if (arrival === "completed" && status === "completed") {
      document.getElementById("result-heading")?.focus();
    }
  }, [arrival, status, page.scan.id]);
  return {
    arrival,
    reload,
    onTerminal: (phase) => {
      setArrival(phase);
      reload();
    },
  };
};

type ViewProps = Omit<ScanPageViewProps, "model"> & { readonly page: ScanPage };

/** The width and the padding of a state without a header on the page wash. */
const narrowState = "content-product px-4 sm:px-6 pt-16 pb-8 sm:pt-24 sm:pb-12";

/** The completed result with its announcement, or the failure. */
const FinishedView = ({
  page,
  locale,
  site,
  post,
  notice,
}: ViewProps & { readonly notice: ReactNode }): ReactElement => {
  const [lens, setLens] = useState<string | null>(null);
  const action = latestPath(locale, page.domain);
  if (page.scan.status !== "completed" || page.result === null) {
    return (
      <div className={narrowState}>
        {notice}
        <FailedView page={page} formAction={action} locale={locale} />
      </div>
    );
  }
  return (
    <CompletedResult
      page={page}
      result={page.result}
      locale={locale}
      site={site}
      lens={lens}
      onLens={setLens}
      rescanAction={page.snapshot ? null : action}
      leadState={post?.kind === "lead" ? post.state : undefined}
      notice={notice}
    />
  );
};

const usePostRescanNotice = (
  domain: string,
  post: ScanPost | null,
): {
  readonly notice: RescanNotice | null;
  readonly dismiss: () => void;
} => {
  const [dismissed, setDismissed] = useState<{
    readonly domain: string;
    readonly post: ScanPost | null;
  } | null>(null);
  const isDismissed = dismissed !== null && dismissed.domain === domain && dismissed.post === post;
  return {
    notice: !isDismissed && post?.kind === "rescan" ? post.notice : null,
    dismiss: () => setDismissed({ domain, post }),
  };
};

const ScanView = (props: ViewProps): ReactElement => {
  const { page, post } = props;
  const arrival = useArrival(page);
  const rescan = useRescan(page.domain, arrival.reload);
  const postNotice = usePostRescanNotice(page.domain, post);
  const notice = rescan.notice ?? postNotice.notice;
  const dismissNotice = (): void => {
    rescan.clear();
    postNotice.dismiss();
  };
  const scanning = page.scan.status === "pending" || page.scan.status === "running";
  // One live region for the whole life of the view: it exists before its text changes, so a
  // screen reader announces the end of a scan.
  return (
    <div onSubmit={rescan.onSubmit} className="contents">
      <p role="status" aria-live="polite" className="sr-only" data-scan-arrival="">
        {arrivalText(arrival.arrival)}
      </p>
      {scanning ? (
        <ScanningView key={page.scan.id} page={page} onTerminal={arrival.onTerminal} />
      ) : (
        <FinishedView
          key={page.scan.id}
          {...props}
          notice={
            notice === null ? null : <RescanFlash notice={notice} onDismiss={dismissNotice} />
          }
        />
      )}
    </div>
  );
};

/** The cross link of the WebMCP audit site. */
const CrossLink = ({
  locale,
  page,
}: {
  readonly locale: string;
  readonly page: ScanPage;
}): ReactElement => (
  <div className="content-product px-4 sm:px-6">
    <Callout type="note" className="mt-0 mb-6">
      <p className="font-semibold">{m.default_this_is_a_webmcp_focused_audit_23425a4b()}</p>
      <p>
        <TextLink
          href={scanUrl(
            "isagentready",
            locale,
            page.domain,
            page.snapshot || (page.result !== null && "contract_version" in page.result)
              ? page.scan.id
              : null,
          )}
          variant="primary"
          trailingIcon="ph-arrow-right-bold"
        >
          {page.result !== null && "contract_version" in page.result
            ? m.web_view_the_full_report_ae558c00()
            : m.default_view_the_full_5_category_audit_3f85d9a3()}
        </TextLink>
      </p>
    </Callout>
  </div>
);

export const ScanPageView = ({
  model,
  locale,
  site,
  post,
  failure = null,
}: ScanPageViewProps): ReactElement => {
  if (failure !== null) {
    return (
      <div className={narrowState}>
        <FailureView failure={failure} />
      </div>
    );
  }
  if (post?.kind === "form") {
    return <ScanFormView locale={locale} value={post.value} error={post.error} />;
  }
  if (model.kind === "missing") {
    return (
      <div className={narrowState}>
        <MissingView domain={model.domain} locale={locale} />
      </div>
    );
  }
  // One element for each state, so the view keeps its state when a scan completes.
  return (
    <>
      <ScanView page={model} locale={locale} site={site} post={post} />
      {site === "webmcpaudit" && model.result !== null && (
        <CrossLink locale={locale} page={model} />
      )}
    </>
  );
};
