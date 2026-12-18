/**
 * The order cards of the private audit page: the payment, queue, crawl and failure states, and
 * the private access link. The URL of the audited site renders as text.
 */
import { m } from "@isagentready/i18n";
import { Link } from "@isagentready/ui/link";
import type { ReactElement, ReactNode, Ref } from "react";
import type { OrderState, OrderView } from "../server/site-audits.ts";
import { ActionButton, ActionLink, inlineLinkClass } from "./monitoring/parts.tsx";
import { type CardTone, StateCard, stateTitleClass, statusText } from "./site-audit.tsx";

const SEGMENTS = 10;

type SegmentState = "done" | "current" | "open";

const segmentTones: Readonly<Record<SegmentState, string>> = {
  done: "bg-primary",
  current: "bg-score-high",
  open: "bg-base-300",
};

const segmentState = (index: number, filled: number): SegmentState =>
  index < filled ? "done" : index === filled ? "current" : "open";

/** The crawl in ten segments. The text next to it gives the numbers. */
const Segments = ({
  checked,
  limit,
  className,
}: {
  readonly checked: number | null;
  readonly limit: number;
  readonly className: string;
}): ReactElement => {
  const filled = checked === null ? -1 : Math.floor((checked / Math.max(limit, 1)) * SEGMENTS);
  return (
    <div className="flex w-full gap-1" aria-hidden="true">
      {Array.from({ length: SEGMENTS }, (_, index) => (
        <div
          key={index}
          className={`flex-1 rounded-[3px] ${className} ${segmentTones[checked === null ? "open" : segmentState(index, filled)]}`}
        />
      ))}
    </div>
  );
};

/** The audited URL with the download of the private access link. */
const PrivateLinkBar = ({
  view,
  base,
}: {
  readonly view: OrderView;
  readonly base: string;
}): ReactElement => (
  <div className="flex w-full flex-wrap items-center gap-2.5 rounded-[14px] border border-border bg-base-100 py-[7px] pr-[7px] pl-3.5">
    <span className="ph-globe size-[15px] shrink-0 text-muted" aria-hidden="true" />
    <p className="min-w-0 flex-1 basis-40 font-mono text-[13px] leading-[18px] font-medium break-all">
      {view.url}
    </p>
    <ActionLink href={`${base}/access-link`} tone="ink" size="sm" icon="ph-link-simple-bold">
      {m.default_save_private_access_link_5b6b8457()}
    </ActionLink>
  </div>
);

const PhaseTile = ({
  label,
  active = false,
  children,
}: {
  readonly label: string;
  readonly active?: boolean;
  readonly children: ReactNode;
}): ReactElement => (
  <div
    className={`min-w-0 rounded-[12px] border px-2.5 py-2 ${active ? "border-primary bg-score-high-tint" : "border-border bg-base-100"}`}
  >
    <p
      className={`font-mono text-[8px] leading-[11px] font-bold uppercase tracking-[0.08em] ${active ? "text-base-content" : "text-muted"}`}
    >
      {label}
    </p>
    <p className="mt-[3px] text-[11.5px] leading-[15px] font-bold">{children}</p>
  </div>
);

type StatusProps = {
  readonly state: OrderState;
  readonly statusRef: Ref<HTMLParagraphElement>;
  readonly className: string;
};

/** The state of the order as a live region. It takes the focus when a live state ends. */
const StatusLine = ({ state, statusRef, className }: StatusProps): ReactElement => (
  <h2 className={className}>
    <span
      role="status"
      aria-live="polite"
      tabIndex={-1}
      ref={statusRef}
      className="block rounded-[8px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {statusText(state)}
    </span>
  </h2>
);

type OrderProps = {
  readonly view: OrderView;
  readonly base: string;
  readonly locale: string;
  readonly statusRef: Ref<HTMLParagraphElement>;
};

/** The crawl with its count. */
const LiveOrderCard = ({
  view,
  base,
  progress,
  statusRef,
}: Omit<OrderProps, "locale"> & {
  readonly progress: NonNullable<OrderView["progress"]>;
}): ReactElement => {
  const checked = String(progress.checked);
  const limit = String(view.maxPages);
  return (
    <div className="flex flex-col rounded-[24px] border border-border bg-base-200 px-5 py-[22px] font-body text-base-content shadow-[0_34px_60px_-46px_#16181f26] sm:px-6">
      <StatusLine
        state={view.state}
        statusRef={statusRef}
        className="mt-[5px] mb-3.5 font-display text-[32px] leading-[1.06] font-extrabold tracking-[-0.03em]"
      />
      <PrivateLinkBar view={view} base={base} />
      <p className="mt-1.5 flex items-start gap-1.5 text-[11.5px] leading-[1.5] text-muted">
        <span className="ph-bookmark-simple mt-[3px] size-3 shrink-0" aria-hidden="true" />
        <span>{m.web_keep_this_private_link_safe_anyone_2ae47d73()}</span>
      </p>
      <div
        className="mt-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2"
        aria-live="polite"
      >
        <p className="flex items-end gap-2">
          <span className="font-display text-[46px] leading-[0.88] font-extrabold tracking-[-0.04em]">
            {checked}
          </span>
          <span className="text-base leading-[22px] font-semibold">
            {m.web_of_limit_pages_checked_ba652445({ limit })}
          </span>
        </p>
        <p className="flex items-center gap-2">
          <span className="rounded-full border border-border bg-base-300 px-[9px] py-1 font-mono text-[9.5px] leading-[12.5px] font-bold text-muted">
            {m.web_count_unavailable_f319fb6b({ count: String(progress.unavailable) })}
          </span>
          <span className="flex items-center gap-[5px] text-[12.5px] leading-4 font-semibold text-muted">
            <span className="ph-clock size-[13px]" aria-hidden="true" />
            {m.web_limit_limit_5fcce0c4({ limit })}
          </span>
        </p>
      </div>
      <div className="mt-3">
        <Segments checked={progress.checked} limit={view.maxPages} className="h-3" />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <PhaseTile label={m.web_payment_ff3eff67()}>{m.web_verified_707ca0cf()}</PhaseTile>
        <PhaseTile label={m.web_crawl_2ee553ee()} active>
          {m.web_page_checked_of_limit_47a69cf1({ checked, limit })}
        </PhaseTile>
        <PhaseTile label={m.web_final_aggregation_c1497f37()}>
          {m.web_when_the_crawl_ends_checked_unavailable_8c9b88ef()}
        </PhaseTile>
        <PhaseTile label={m.web_recheck_2ace8dc2()}>
          {m.web_14_days_from_first_completion_682bed8d()}
        </PhaseTile>
      </div>
    </div>
  );
};

/** The text below the state title, when the state needs one. */
const stateDetail = (view: OrderView): string | null => {
  if (view.state === "pending") {
    return view.canResume || !view.canStartNew
      ? m.default_returning_from_checkout_does_not_confirm_76ed01fc()
      : m.default_this_checkout_is_no_longer_available_29effd19();
  }
  if (view.state === "queued" && view.queuePlace !== null) {
    return m.web_place_position_in_the_audit_queue_4eec6729({ position: String(view.queuePlace) });
  }
  if (view.retryAvailable) {
    return m.default_the_run_could_not_complete_you_2c430c9d();
  }
  return view.retryExhausted ? m.default_the_retry_limit_has_been_reached_e746751b() : null;
};

const stateTones: Readonly<Record<OrderState, CardTone>> = {
  pending: "plain",
  preparing: "plain",
  queued: "plain",
  running: "plain",
  completed: "plain",
  expired: "quiet",
  refunded: "quiet",
  failed: "danger",
};

/** A post of an order action. */
const OrderAction = ({
  action,
  children,
}: {
  readonly action: string;
  readonly children: ReactNode;
}): ReactElement => (
  <form action={action} method="post">
    {children}
  </form>
);

type ActionProps = Omit<OrderProps, "statusRef">;

/** The next steps of an order that has no confirmed payment. */
const PaymentActions = ({ view, base, locale }: ActionProps): ReactElement => (
  <>
    {view.canResume && (
      <OrderAction action={`${base}/resume`}>
        <ActionButton type="submit" size="sm">
          {m.default_resume_payment_a7f58206()}
        </ActionButton>
      </OrderAction>
    )}
    {view.canStartNew && (
      <ActionLink href={`/${locale}/audits`} tone={view.canResume ? "outline" : "strong"} size="sm">
        {m.default_start_a_new_checkout_5d656990()}
      </ActionLink>
    )}
  </>
);

/** The next steps of a failed run: a retry, or the contact page when the attempts are spent. */
const RetryActions = ({ view, base, locale }: ActionProps): ReactElement => (
  <>
    {view.retryAvailable && (
      <OrderAction action={`${base}/retry`}>
        <ActionButton type="submit" tone="danger" size="sm">
          {m.default_retry_audit_5e7da584()}
        </ActionButton>
      </OrderAction>
    )}
    {view.retryExhausted && (
      <Link
        href={`/${locale}/contact`}
        className={`${inlineLinkClass} text-score-low-text! leading-4`}
      >
        {m.default_contact_us_about_this_audit_59483b09()}
      </Link>
    )}
  </>
);

const OrderActions = (props: ActionProps): ReactElement => (
  <div className="mt-auto flex flex-wrap items-center gap-2 pt-1 empty:hidden">
    <PaymentActions {...props} />
    <RetryActions {...props} />
  </div>
);

/** The audited URL and the private link of an order without a running count. */
const PrivateLinkCard = ({
  view,
  base,
}: {
  readonly view: OrderView;
  readonly base: string;
}): ReactElement => (
  <div className="flex min-w-0 flex-col gap-3.5 rounded-[20px] border border-border bg-base-200 p-5 font-body text-base-content sm:p-6">
    <h2 className="text-[17px] leading-[22px] font-bold">
      {m.default_your_private_audit_92018c14()}
    </h2>
    <PrivateLinkBar view={view} base={base} />
    <p className="text-[13px] leading-5 text-muted">
      {m.default_keep_this_private_link_safe_anyone_0e8298dd()}{" "}
      {m.web_the_link_works_once_opening_it_dfc24f0a()}
    </p>
  </div>
);

/** The state of an order, its private link and the next step. */
export const OrderCard = ({ view, base, locale, statusRef }: OrderProps): ReactElement => {
  if (view.state === "running" && view.progress !== null) {
    return <LiveOrderCard view={view} base={base} progress={view.progress} statusRef={statusRef} />;
  }
  const detail = stateDetail(view);
  return (
    <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
      <StateCard
        tone={stateTones[view.state]}
        title={<StatusLine state={view.state} statusRef={statusRef} className={stateTitleClass} />}
      >
        {detail !== null && <p>{detail}</p>}
        {view.state === "running" && (
          <>
            <Segments checked={null} limit={view.maxPages} className="h-2.5" />
            <p className="font-mono text-[10px] leading-3 text-muted">
              {m.web_no_count_yet_a_segment_fills_5dabc7d7({
                pages: String(Math.round(view.maxPages / SEGMENTS)),
              })}
            </p>
          </>
        )}
        <OrderActions view={view} base={base} locale={locale} />
      </StateCard>
      <PrivateLinkCard view={view} base={base} />
    </div>
  );
};
