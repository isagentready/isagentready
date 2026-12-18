import { FaviconTile } from "@isagentready/ui/atoms/favicon-tile";
import { m } from "@isagentready/i18n";
import type { ComparePending, SideStatus } from "@isagentready/rankings-page/compare-model";
import { Link } from "@isagentready/ui/link";
import { useRouter } from "@tanstack/react-router";
import { useEffect, type ReactElement, type ReactNode } from "react";
import type { StartNotice } from "../../server/compare-request.ts";
import type { PageContext } from "../../shell/context.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { PAGE_WASH } from "../page-wash.ts";
import { cx } from "../scan/cx.ts";
import { comparePath } from "./outcome.ts";
import { FOCUS, SubmitButton } from "./parts.tsx";

/** The wait between two loads of the status of running scans. */
const RELOAD_MS = 5_000;

/**
 * While a scan waits or runs, the page loads the status again every 5 seconds. With JavaScript,
 * the router loads the view in place, so the focus and the reading position stay. Without
 * JavaScript, a refresh in `<noscript>` loads the page again.
 */
const useReloadWhile = (active: boolean): void => {
  const router = useRouter();
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const timer = setInterval(() => void router.invalidate(), RELOAD_MS);
    return () => clearInterval(timer);
  }, [active, router]);
};

/** The states of a pair, from the state that decides the page to the state that does not. */
type Phase = "active" | "stopped" | "missing";

const phases: Readonly<Record<SideStatus, Phase | null>> = {
  pending: "active",
  running: "active",
  failed: "stopped",
  canceled: "stopped",
  none: "missing",
  completed: null,
};

const phasesOf = (view: ComparePending): ReadonlySet<Phase | null> =>
  new Set([phases[view.a.status], phases[view.b.status]]);

const badges: Readonly<
  Record<
    SideStatus,
    { readonly tone: string; readonly icon: string | null; readonly label: () => string }
  >
> = {
  completed: {
    tone: "bg-score-high-tint text-score-high-text",
    icon: "ph-check-bold",
    label: m.default_done_d59943bf,
  },
  running: {
    tone: "bg-secondary/10 text-secondary",
    icon: "ph-spinner-gap-bold motion-safe:animate-spin",
    label: m.default_scanning_1d948d5a,
  },
  pending: {
    tone: "bg-base-300 text-muted",
    icon: "ph-clock-bold",
    label: m.default_waiting_to_start_a971186b,
  },
  failed: {
    tone: "bg-base-200 text-score-low-text",
    icon: "ph-warning-circle-bold",
    label: m.web_scan_failed_afb22a17,
  },
  canceled: { tone: "bg-base-300 text-muted", icon: null, label: m.default_scan_canceled_8de1a53d },
  none: { tone: "bg-base-300 text-muted", icon: null, label: m.web_not_scanned_yet_bcc80afa },
};

const PendingSide = ({ side }: { readonly side: ComparePending["a"] }): ReactElement => {
  const badge = badges[side.status];
  return (
    <li
      data-status={side.status}
      className={cx(
        "flex min-w-0 items-center gap-3 rounded-[20px] border p-[18px]",
        side.status === "failed"
          ? "border-score-low/40 bg-score-low-tint"
          : "border-border bg-base-200",
      )}
    >
      <FaviconTile domain={side.domain} size="sm" />
      <span
        className="min-w-0 grow truncate font-display text-base font-bold leading-5 text-base-content"
        title={side.domain}
      >
        {side.domain}
      </span>
      <span
        className={cx(
          "flex shrink-0 items-center gap-1.5 rounded-full px-[10px] py-1 text-xs font-semibold leading-4",
          badge.tone,
        )}
      >
        {badge.icon !== null && <span className={cx(badge.icon, "size-3")} aria-hidden="true" />}
        {badge.label()}
      </span>
    </li>
  );
};

const noticeText = (notice: StartNotice): ReactNode =>
  notice.kind === "failed" ? (
    <>
      <strong className="font-bold">{`${m.default_could_not_start_scan_e43eda7a()}.`}</strong>{" "}
      {m.default_something_went_wrong_on_our_end_e14302d9()}
    </>
  ) : (
    m.default_you_ve_reached_the_scan_limit_e8994697({ count: notice.minutes })
  );

/** The form that starts each scan that is missing, failed or canceled. */
const StartScans = ({
  locale,
  view,
  retry,
}: {
  readonly locale: string;
  readonly view: ComparePending;
  readonly retry: boolean;
}): ReactElement => (
  <form
    method="post"
    action={comparePath(locale, view.a.domain, view.b.domain)}
    className="flex flex-col sm:items-center"
  >
    <SubmitButton variant={retry ? "outline" : "primary"}>
      {retry ? m.web_try_again_79dded10() : m.web_start_the_scans_6b0e105c()}
    </SubmitButton>
  </form>
);

/** The note of the reload and the refresh of a page without JavaScript. */
const ReloadNote = (): ReactElement => (
  <>
    {/* A fixed tag without data from the request. React does not parse it. */}
    <noscript dangerouslySetInnerHTML={{ __html: '<meta http-equiv="refresh" content="5">' }} />
    <p className="flex items-start gap-[10px] rounded-[14px] bg-base-300 px-[14px] py-3 text-[13px] leading-5 text-base-content">
      <span className="ph-arrow-clockwise-bold mt-0.5 size-4 shrink-0" aria-hidden="true" />
      {m.web_this_page_loads_again_every_5_aff3210e()}
    </p>
  </>
);

type Heading = { readonly title: string; readonly subtitle: string };

const headingOf = (view: ComparePending, current: ReadonlySet<Phase | null>): Heading => {
  if (current.has("active")) {
    return {
      title: m.default_scanning_e933f5c4(),
      subtitle: m.default_analyzing_both_websites_for_ai_agent_44d25131(),
    };
  }
  const pair = m.default_domain_a_vs_domain_b_40bd62d1({
    domain_a: view.a.domain,
    domain_b: view.b.domain,
  });
  return [view.a.status, view.b.status].includes("failed")
    ? { title: m.web_scan_failed_afb22a17(), subtitle: pair }
    : { title: pair, subtitle: m.web_compare_scores_categories_and_profiles_for_15489753() };
};

/** A pair with a scan that is not complete: the status of each side and the next action. */
export const ComparePendingView = ({
  context,
  view,
  notice,
}: {
  readonly context: PageContext;
  readonly view: ComparePending;
  readonly notice: StartNotice | null;
}): ReactElement => {
  const { locale } = context;
  const current = phasesOf(view);
  const heading = headingOf(view, current);
  const active = current.has("active");
  useReloadWhile(active);
  return (
    <>
      <div className={PAGE_WASH}>
        <section className="content-product flex flex-col gap-5 px-4 pt-6 sm:px-6 lg:pt-16">
          <Link
            href={`/${locale}/compare`}
            className={cx(
              "-my-3 flex h-11 items-center gap-1.5 self-start rounded-lg text-sm font-medium leading-5 text-muted hover:text-base-content",
              FOCUS,
            )}
          >
            <span className="ph-caret-left-bold size-3" aria-hidden="true" />
            {m.default_compare_d78c5032()}
          </Link>
          <div className="flex flex-col items-center gap-2 text-center">
            <h1 className="text-balance font-display text-[32px] font-extrabold leading-9 tracking-[-0.02em] text-base-content [overflow-wrap:anywhere] hyphens-none lg:text-[48px] lg:leading-[50px]">
              {heading.title}
            </h1>
            <p className="text-sm leading-5 text-muted [overflow-wrap:anywhere]">
              {heading.subtitle}
            </p>
          </div>
          <ul className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-4" aria-live="polite">
            <PendingSide side={view.a} />
            <PendingSide side={view.b} />
          </ul>
          {notice !== null && (
            <p
              role="alert"
              className="rounded-[14px] border border-border bg-base-200 px-5 py-4 text-sm leading-5 text-base-content"
            >
              {noticeText(notice)}
            </p>
          )}
          {(current.has("stopped") || current.has("missing")) && (
            <StartScans
              locale={locale}
              view={view}
              retry={current.has("stopped") || notice?.kind === "failed"}
            />
          )}
          {active && <ReloadNote />}
        </section>
      </div>
      <PageFooter context={context} />
    </>
  );
};
