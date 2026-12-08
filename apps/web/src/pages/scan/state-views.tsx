/**
 * The states of the scan page without a result: scanning (queued, starting, running), failed or
 * canceled, missing, and the scan form after a form post without JavaScript. Ports of
 * `render_scanning/1`, `render_failed/1` and `render_not_found/1` of `ScanLive`.
 */
import { m } from "@isagentready/i18n";
import type { FailureKind, ScanPage } from "@isagentready/scan-page/model";
import type { ScanPhase } from "@isagentready/scan-progress/client";
import { CompanyBadge } from "@isagentready/ui/atoms/company-badge";
import { ScanProgress, stepStatusText } from "@isagentready/ui/atoms/scan-progress";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import { Hero } from "@isagentready/ui/features/hero";
import { ScanForm } from "@isagentready/ui/features/scan-form";
import { categoryIcon } from "@isagentready/ui/helpers";
import { useState, type ReactElement } from "react";
import { ScanEntryForm } from "../../slots/scan-entry.tsx";
import { failureSuggestions } from "./copy.ts";
import type { PageFailure } from "./route-data.ts";
import {
  initialProgress,
  POLL_INTERVAL_MS,
  useLiveProgress,
  type LiveProgress,
} from "./live-progress.ts";

/** The steps of `build_steps/0` for legacy scans, in the order of the scanner. */
const legacyStepCategories = [
  ["discovery", () => m.default_ai_content_discovery_8382e3c2()],
  ["structured_data", () => m.default_ai_search_signals_0758cefe()],
  ["semantics", () => m.default_content_semantics_d93b8f4b()],
  ["agent_protocols", () => m.default_agent_protocols_da5d0725()],
  ["security", () => m.default_security_trust_aa081401()],
  ["training_exposure", () => m.default_ai_training_exposure_ba65523a()],
] as const;

const legacyLabels = new Map<string, () => string>(legacyStepCategories);

/**
 * The four headline categories of methodology 2027-01 in the order of the report
 * (`version202701.categories`). The scanner runs `discovery` last, so the first step completes
 * last. A test keeps this order equal to the report order.
 */
const headlineProgressCategories = [
  {
    id: "access_discovery",
    label: () => m.scanner_access_and_discovery_d295a9ee(),
    icon: "ph-magnifying-glass-duotone",
    checkers: ["discovery"],
  },
  {
    id: "readable_content",
    label: () => m.scanner_readable_content_6d4d8afe(),
    icon: "ph-article-duotone",
    checkers: ["structured_data", "semantics"],
  },
  {
    id: "interaction",
    label: () => m.scanner_interaction_26d58a69(),
    icon: "ph-cursor-click-duotone",
    checkers: ["semantics"],
  },
  {
    id: "agent_interfaces",
    label: () => m.scanner_agent_interfaces_dc97bf10(),
    icon: "ph-plugs-connected-duotone",
    checkers: ["agent_protocols", "security"],
  },
] as const;

const headlineCheckerLabels: ReadonlyMap<string, () => string> = new Map([
  ["structured_data", () => m.scanner_readable_content_6d4d8afe()],
  ["semantics", () => m.scanner_readable_content_6d4d8afe()],
  ["agent_protocols", () => m.scanner_agent_interfaces_dc97bf10()],
  ["security", () => m.scanner_agent_interfaces_dc97bf10()],
  ["discovery", () => m.scanner_access_and_discovery_d295a9ee()],
  ["training_exposure", () => m.scanner_ai_usage_preferences_739c7490()],
]);

const isTerminalStep = (status: string | undefined): boolean =>
  status === "done" || status === "error";

const rawCategoryStatus = (
  steps: Readonly<Record<string, string>>,
  checkers: ReadonlyArray<string>,
): "done" | "error" | "active" | "pending" => {
  const statuses = checkers.map((id) => steps[id]);
  if (statuses.every(isTerminalStep)) {
    return statuses.some((status) => status === "error") ? "error" : "done";
  }
  return statuses.some((status) => status !== undefined) ? "active" : "pending";
};

/**
 * True when a step with these checkers can be the running step. The scanner runs one checker at a
 * time. After a reconnect, the hub sends only its latest state, so an earlier checker can keep a
 * stale "active" status. When the current checker is known, only a step of that checker runs.
 */
const mayRun = (checkers: ReadonlyArray<string>, current: string | null): boolean =>
  current === null || checkers.includes(current);

/** Marks a step done only after every checker feeding it finishes, with at most one step active. */
const headlineStepStatuses = (
  steps: Readonly<Record<string, string>>,
  current: string | null,
): ReadonlyArray<{ readonly label: string; readonly status: string; readonly icon: string }> => {
  let hasActive = false;
  return headlineProgressCategories.map((category) => {
    const raw = rawCategoryStatus(steps, category.checkers);
    const runs = raw === "active" && !hasActive && mayRun(category.checkers, current);
    const status = raw === "active" && !runs ? "pending" : raw;
    if (status === "active") {
      hasActive = true;
    }
    return {
      label: category.label(),
      status,
      icon: category.icon,
    };
  });
};

/** The six legacy steps, with at most one step active: the step of the current checker. */
const legacyStepStatuses = (
  steps: Readonly<Record<string, string>>,
  current: string | null,
): ReadonlyArray<{
  readonly label: string;
  readonly status: string;
  readonly icon: string | undefined;
}> => {
  let hasActive = false;
  return [...legacyLabels.keys()].map((id) => {
    const raw = steps[id] ?? "pending";
    const runs = raw === "active" && !hasActive && mayRun([id], current);
    if (runs) {
      hasActive = true;
    }
    return {
      label: legacyLabels.get(id)?.() ?? id,
      status: raw === "active" && !runs ? "pending" : raw,
      icon: categoryIcon(id),
    };
  });
};

/** The progress steps shown during a scan: four 2027-01 categories, or the six legacy categories. */
export const progressSteps = (
  progress: LiveProgress,
  reported: boolean,
): ReadonlyArray<{
  readonly label: string;
  readonly status: string;
  readonly icon: string | undefined;
}> =>
  reported
    ? headlineStepStatuses(progress.steps, progress.checker)
    : legacyStepStatuses(progress.steps, progress.checker);

const checkerMessageSubtitle = (category: string, message: string | null): string => {
  if (message?.includes("timed out")) {
    return m.web_category_timed_out_c7fbc701({ category });
  }
  if (message?.includes("failed")) {
    return m.web_category_failed_a0ddf5c3({ category });
  }
  if (message?.includes("complete")) {
    return m.web_category_complete_71168879({ category });
  }
  return m.web_checking_category_166b165a({ category });
};

/** The translated subtitle for the current scan progress state. */
export const progressSubtitle = (progress: LiveProgress, reported: boolean): string => {
  if (progress.phase === "queued") {
    return progress.queuePosition >= 1
      ? m.web_queued_position_position_2b08b607({ position: progress.queuePosition })
      : m.default_waiting_to_start_a971186b();
  }
  if (progress.phase === "starting") {
    return m.web_starting_scanner_c421a951();
  }
  if (progress.phase === "completed") {
    return m.web_scan_complete_95e63c2d();
  }
  if (progress.checker !== null) {
    const labelMap = reported ? headlineCheckerLabels : legacyLabels;
    const label = labelMap.get(progress.checker)?.();
    if (label !== undefined) {
      return checkerMessageSubtitle(label, progress.message);
    }
  }
  if (progress.message?.includes("Fetching")) {
    return m.web_fetching_page_65a8bf48();
  }
  if (progress.message?.includes("Scan complete") || progress.percent >= 100) {
    return m.web_scan_complete_95e63c2d();
  }
  return m.default_scanning_1d948d5a();
};

/** The steps that the live region announces. */
type AnnouncedSteps = ReadonlyArray<{ readonly label: string; readonly status: string }>;

/**
 * The text of the live region after a progress change, or `null` when a screen reader must hear
 * nothing. The region announces each step with a new status, and nothing else: a new phase, a new
 * percentage, a new queue position or a new checker message gives no announcement. A step that
 * goes back to waiting gives no announcement.
 */
export const progressAnnouncement = (
  previous: AnnouncedSteps | null,
  current: AnnouncedSteps,
): string | null => {
  if (previous === null) {
    return null;
  }
  const changedSteps = current
    .filter((step, index) => step.status !== "pending" && previous[index]?.status !== step.status)
    .map((step) => `${step.label}: ${stepStatusText(step.status)}`);
  return changedSteps.length === 0 ? null : changedSteps.join(". ");
};

/** The progress key that changes only when the status of a step changes. */
const announcedKey = (steps: AnnouncedSteps): string => steps.map((step) => step.status).join("|");

/**
 * The text of the live region of the steps. The first state gives an empty region, so the region
 * exists before its first announcement. The text changes only with `progressAnnouncement`.
 */
const useProgressAnnouncement = (steps: AnnouncedSteps): string => {
  const key = announcedKey(steps);
  const [state, setState] = useState({ key, steps, text: "" });
  if (state.key !== key) {
    const text = progressAnnouncement(state.steps, steps) ?? state.text;
    setState({ key, steps, text });
    return text;
  }
  return state.text;
};

/** The queue and the start of a container: the states that Phoenix did not have. */
const WaitNotice = ({ progress }: { readonly progress: LiveProgress }): ReactElement | null => {
  const queued = progress.phase === "queued" && progress.queuePosition >= 1;
  if (!queued && progress.phase !== "starting") {
    return null;
  }
  return (
    <div className="max-w-md mx-auto w-full mb-6" data-scan-wait={progress.phase}>
      <div className="flex items-center gap-3 rounded-xl bg-base-content/[0.04] border border-base-content/[0.06] px-5 py-4">
        <span
          className="ph-hourglass-bold size-5 shrink-0 text-primary animate-pulse"
          aria-hidden="true"
        />
        <div className="flex-1 min-w-0 text-left">
          <p className="text-sm font-medium">
            {queued
              ? m.default_you_re_next_in_line_0bbb2620({ count: progress.queuePosition })
              : m.web_the_scanner_is_starting_this_can_316622fe()}
          </p>
          <p className="text-xs text-base-content/65 mt-0.5">
            {m.default_your_scan_will_start_shortly_2bc35f7e()}
          </p>
        </div>
      </div>
    </div>
  );
};

/** `render_scanning/1` with the live progress. */
export const ScanningView = ({
  page,
  onTerminal,
}: {
  readonly page: ScanPage;
  readonly onTerminal: (phase: ScanPhase) => void;
}): ReactElement => {
  const status = page.scan.status === "pending" ? "pending" : "running";
  const progress = useLiveProgress(
    page.scan.id,
    initialProgress(status, page.queue_position),
    onTerminal,
  );
  const reported = page.scan.progress_steps === "reported";
  const steps = progressSteps(progress, reported);
  const subtitle = progressSubtitle(progress, reported);
  const announcement = useProgressAnnouncement(steps);
  return (
    <Hero size="lg" editorial title={m.default_scanning_e933f5c4()} subtitle={subtitle}>
      <div className="flex items-center justify-center gap-3 text-2xl md:text-3xl mb-8">
        <CompanyBadge url={`https://${page.domain}`} name={page.domain} size="md" />
        <span className="truncate">{page.domain}</span>
      </div>
      <WaitNotice progress={progress} />
      <p role="status" aria-live="polite" className="sr-only" data-scan-live-region="">
        {announcement}
      </p>
      <noscript>
        <meta httpEquiv="refresh" content={String(POLL_INTERVAL_MS / 1_000)} />
        <p className="text-sm text-base-content/65 mb-6">
          {m.web_this_page_refreshes_every_seconds_seconds_56f9f979({
            seconds: POLL_INTERVAL_MS / 1_000,
          })}
        </p>
      </noscript>
      {progress.polling && (
        <p className="text-xs text-base-content/65 mb-4" data-scan-polling="">
          {m.web_live_updates_are_not_available_the_cef48d22()}
        </p>
      )}
      <div className="max-w-2xl mx-auto w-full">
        <Card size="lg">
          <div className="space-y-6">
            <div
              className="w-full bg-base-300/30 rounded-full h-2 overflow-hidden"
              role="progressbar"
              aria-label={m.web_scan_progress_eee3a299()}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress.percent > 0 ? progress.percent : undefined}
            >
              <div
                className={
                  progress.percent > 0
                    ? "h-full bg-gradient-to-r from-primary to-secondary rounded-full transition-all duration-500 ease-out"
                    : "h-full w-1/3 bg-gradient-to-r from-primary to-secondary rounded-full animate-pulse motion-reduce:animate-none"
                }
                style={progress.percent > 0 ? { width: `${progress.percent}%` } : undefined}
              />
            </div>
            {steps.length > 0 && (
              <ScanProgress id="scan-progress" steps={steps} orientation="vertical" />
            )}
          </div>
        </Card>
      </div>
    </Hero>
  );
};

/** `error_description/2`. A canceled scan has no stored text. */
const failureText = (page: ScanPage): string => {
  if (page.scan.error_message !== null) {
    return page.scan.error_message;
  }
  return page.scan.status === "canceled"
    ? m.default_scan_canceled_8de1a53d()
    : m.default_an_unexpected_error_occurred_73e9e18a();
};

/** `render_failed/1`. "Try Again" posts the domain to the scan form. */
export const FailedView = ({
  page,
  formAction,
}: {
  readonly page: ScanPage;
  readonly formAction: string;
}): ReactElement => {
  const kind: FailureKind | null = page.scan.failure_kind;
  return (
    <div className="max-w-2xl mx-auto space-y-8" data-scan-failed={page.scan.status}>
      <AlertCard
        icon="ph-warning-bold"
        iconColor="error"
        editorial
        headingLevel="h1"
        title={m.web_scan_failed_afb22a17()}
        description={failureText(page)}
      >
        <div className="mt-4 space-y-3">
          <p className="text-sm text-base-content/65">{m.default_suggestions_a0845046()}</p>
          <ul className="text-sm text-base-content/65 space-y-1 list-disc list-inside">
            {failureSuggestions(kind).map((suggestion) => (
              <li key={suggestion}>{suggestion}</li>
            ))}
          </ul>
          <form action={formAction} method="post" data-rescan-form="">
            <input type="hidden" name="scan[url]" value={page.domain} />
            <input type="hidden" name="rescan" value="1" />
            <Button type="submit" variant="primary" icon="ph-arrow-clockwise-bold">
              {m.web_try_again_79dded10()}
            </Button>
          </form>
        </div>
      </AlertCard>
    </div>
  );
};

/** `render_not_found/1`. */
export const MissingView = ({
  domain,
  locale,
}: {
  readonly domain: string | null;
  readonly locale: string;
}): ReactElement => (
  <EmptyState
    icon="ph-magnifying-glass-bold"
    editorial
    headingLevel="h1"
    title={m.web_scan_not_found_44055113()}
    description={
      domain === null
        ? m.default_this_page_does_not_exist_af1ef6c9()
        : m.web_no_scan_results_found_for_domain_280082ae({ domain })
    }
    className={domain !== null ? "[&>div:last-child]:w-full" : undefined}
  >
    {domain !== null ? (
      <ScanEntryForm
        key={domain}
        locale={locale}
        value={domain}
        placeholder={m.default_enter_website_url_ef09c32b()}
        buttonText={m.web_scan_now_1d74dd36()}
        toolName={null}
        className="mx-auto"
      />
    ) : (
      <Button href={`/${locale}/`} variant="primary" icon="ph-scan-bold">
        {m.default_scan_a_website_1240d944()}
      </Button>
    )}
  </EmptyState>
);

/** The scan form with the error of a form post without JavaScript. */
export const ScanFormView = ({
  locale,
  value,
  error,
}: {
  readonly locale: string;
  readonly value: string;
  readonly error: string;
}): ReactElement => (
  <Hero size="lg" editorial title={m.default_scan_a_website_1240d944()}>
    <div className="max-w-2xl mx-auto w-full" data-scan-form-error="">
      <ScanForm
        action={`/${locale}/scan`}
        method="post"
        name="scan[url]"
        placeholder={m.default_enter_website_url_ef09c32b()}
        buttonText={m.web_scan_now_1d74dd36()}
        value={value}
        error={error}
        toolName={null}
      />
    </div>
  </Hero>
);

/** The page data could not load: the limit of the visitor, or the API. */
export const FailureView = ({ failure }: { readonly failure: PageFailure }): ReactElement =>
  failure.kind === "rate-limited" ? (
    <EmptyState
      icon="ph-clock-bold"
      editorial
      headingLevel="h1"
      title={m.default_too_many_requests_2c627094()}
      description={m.default_you_ve_submitted_too_many_requests_70e0562f()}
    />
  ) : (
    <EmptyState
      icon="ph-warning-bold"
      editorial
      headingLevel="h1"
      title={m.default_something_went_wrong_please_try_again_d3709005()}
    />
  );
