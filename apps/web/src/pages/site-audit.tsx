/**
 * The shared parts of the site audit pages: the input of the order loader, the texts of an order
 * state, the price, and the notices. `site-audit-order.tsx` holds the order cards and
 * `site-audit-report.tsx` holds the report.
 */
import { m } from "@isagentready/i18n";
import type { ReactElement, ReactNode } from "react";
import type { OrderState, OrderView, Plan } from "../server/site-audits.ts";
import { ActionLink } from "./monitoring/parts.tsx";

const fieldOf = (input: unknown, key: string): unknown =>
  typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;

/** The input of the order loader: the order id, and whether the reports load too. */
export const orderRequest = (
  input: unknown,
): { readonly id: string; readonly reports: boolean } => {
  const id = fieldOf(input, "id");
  return { id: typeof id === "string" ? id : "", reports: fieldOf(input, "reports") !== false };
};

/** What the progress looks at: a change of one of these values reloads the page. */
export const progressKey = (view: OrderView): string =>
  view.progress === null
    ? `${view.state}:${view.queuePlace ?? ""}`
    : `${view.state}:${view.progress.checked}:${view.progress.unavailable}`;

/** A state that the page looks at again: payment, queue or crawl. */
export const isLive = (state: OrderState): boolean =>
  state === "pending" || state === "preparing" || state === "queued" || state === "running";

/** `price/1`: euro, without `.00`. */
export const price = (cents: number): string => `€${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;

/** `status_text/2`. */
export const statusText = (state: OrderState): string => {
  switch (state) {
    case "pending":
      return m.default_awaiting_payment_confirmation_102a3510();
    case "expired":
      return m.default_checkout_expired_220a4c5a();
    case "refunded":
      return m.default_payment_refunded_completed_evidence_remains_available_ce9e37c2();
    case "queued":
      return m.default_your_audit_is_queued_888bc05e();
    case "running":
      return m.default_checking_your_website_b25c7f2f();
    case "completed":
      return m.default_audit_completed_789e7543();
    case "failed":
      return m.default_audit_could_not_complete_0096e5ed();
    case "preparing":
      return m.default_payment_verified_preparing_your_audit_91f7f083();
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
};

/** The label of a purchase option. */
export const planLabel = (plan: Plan): string =>
  m.web_up_to_pages_pages_price_2cfc4496({
    pages: String(plan.maxPages),
    price: price(plan.amountCents),
  });

/** The notices of a redirect after a refused action, by the `notice` query value. */
export type Notice = "checkout_failed" | "checkout_unavailable" | "run_refused";

export const noticeOf = (value: unknown): Notice | null =>
  value === "checkout_failed" || value === "checkout_unavailable" || value === "run_refused"
    ? value
    : null;

const noticeText = (notice: Notice): string => {
  switch (notice) {
    case "checkout_failed":
      return m.default_checkout_could_not_start_check_the_b0efcaad();
    case "checkout_unavailable":
      return m.default_this_checkout_is_no_longer_available_29effd19();
    case "run_refused":
      return m.default_this_run_cannot_start_check_the_fee8e96e();
    default: {
      const exhaustive: never = notice;
      return exhaustive;
    }
  }
};

const cardTones = {
  plain: "border-border bg-base-200",
  quiet: "border-transparent bg-base-300",
  danger: "border-score-low bg-score-low-tint",
  good: "border-score-high bg-score-high-tint",
} as const;

export type CardTone = keyof typeof cardTones;

/** A state card of an audit page: a title, a text and the next step. */
export const StateCard = ({
  tone,
  title,
  className = "",
  children,
}: {
  readonly tone: CardTone;
  readonly title: ReactNode;
  readonly className?: string;
  readonly children?: ReactNode;
}): ReactElement => (
  <div
    className={`flex min-w-0 flex-col gap-2.5 rounded-[16px] border p-5 font-body text-[13px] leading-5 text-base-content ${cardTones[tone]} ${className}`}
  >
    {title}
    {children}
  </div>
);

/** The title of a state card. */
export const stateTitleClass = "text-base leading-5 font-bold";

/** The alert of a redirect after a refused checkout or run. */
export const NoticeFlash = ({
  notice,
  className = "",
}: {
  readonly notice: Notice | null;
  readonly className?: string;
}): ReactElement | null =>
  notice === null ? null : (
    <div role="alert" className={className}>
      <StateCard
        tone={notice === "run_refused" ? "quiet" : "danger"}
        title={
          <p className="text-sm leading-[18px] font-bold">
            {notice === "run_refused"
              ? m.default_your_private_audit_92018c14()
              : m.web_checkout_failed_62ff290c()}
          </p>
        }
      >
        <p>{noticeText(notice)}</p>
        {notice === "checkout_failed" && (
          <a
            href="#audit-checkout"
            className="self-start rounded-sm font-bold text-score-low-text underline decoration-1 underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {m.web_try_again_79dded10()}
          </a>
        )}
      </StateCard>
    </div>
  );

/** The calm notice of the acquisition page when checkout is paused. */
export const CheckoutUnavailable = ({ locale }: { readonly locale: string }): ReactElement => (
  <StateCard
    tone="quiet"
    title={
      <p className="text-sm leading-[18px] font-bold">
        {m.default_checkout_is_currently_unavailable_00a85f61()}
      </p>
    }
  >
    <p>{m.default_the_free_homepage_scan_is_still_d02e1b34()}</p>
    <ActionLink href={`/${locale}/`} size="sm" className="mt-1 self-start">
      {m.default_free_homepage_scan_8eae7414()}
    </ActionLink>
  </StateCard>
);
