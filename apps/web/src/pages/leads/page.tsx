/**
 * Confirmation and outcome views for lead email verification and unsubscribe.
 * Ports `LeadController` and `lead_html/confirm.html.heex` using the shared
 * UI card and button primitives without Effect in the browser bundle.
 */
import { m, type Locale } from "@isagentready/i18n";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import type { ReactElement, ReactNode } from "react";
import { pageHead, type Head } from "../../shell/head.ts";
import type { UnsubscribeOutcome, VerifyOutcome } from "./route-data.ts";

type LeadPageKind = "verify" | "unsubscribe";
type HeadMatch = Parameters<typeof pageHead>[0];

interface OutcomeView {
  readonly icon: string;
  readonly iconTone: "success" | "warning";
  readonly role: "status" | "alert";
  readonly title: string;
  readonly description: string;
  readonly retryable: boolean;
  readonly showScanCta: boolean;
}

/**
 * Document head for lead token pages. Strips the token from the pathname
 * before generating canonical and hrefLang links, and marks the page noindex.
 */
export const leadHead =
  (kind: LeadPageKind) =>
  ({ match }: { readonly match: HeadMatch }): Head => {
    const { locale } = match.context;
    const pageTitle =
      kind === "verify"
        ? m.default_verify_your_email_8c673aad({}, { locale })
        : m.default_unsubscribe_89b9d2d4({}, { locale });
    return pageHead(
      { ...match, pathname: `/${locale}/` },
      { pageTitle, seo: { robots: "noindex, nofollow" } },
    );
  };

const actionPath = (locale: Locale, kind: LeadPageKind, token: string): string =>
  `/${locale}/${kind}/${encodeURIComponent(token)}`;

const LeadCardFrame = ({
  icon,
  iconTone,
  title,
  description,
  role,
  children,
}: {
  readonly icon: string;
  readonly iconTone: "neutral" | "success" | "warning";
  readonly title: string;
  readonly description: string;
  readonly role?: "status" | "alert" | undefined;
  readonly children: ReactNode;
}): ReactElement => {
  const badgeClass =
    iconTone === "success"
      ? "bg-success/15 text-success"
      : iconTone === "warning"
        ? "bg-warning/15 text-warning"
        : "bg-base-content/[0.06] text-base-content/65";
  return (
    <section className="min-h-[70vh] px-5 py-10 sm:grid sm:place-items-center sm:px-8 sm:py-16">
      <Card surface="elevated" className="mx-auto w-full max-w-xl">
        <div
          className="flex flex-col items-center justify-center py-10 text-center sm:py-12"
          role={role}
        >
          <div
            className={`mb-6 flex size-16 items-center justify-center rounded-full ${badgeClass}`}
          >
            <span className={`${icon} size-8`} aria-hidden="true" />
          </div>
          <h1 className="text-editorial-heading text-2xl sm:text-3xl">{title}</h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-base-content/70 sm:text-base">
            {description}
          </p>
          <div className="mt-6 flex flex-col items-center gap-3">{children}</div>
        </div>
      </Card>
    </section>
  );
};

const outcomeSpec = (
  tone: "success" | "warning",
  title: string,
  description: string,
  options: { readonly retryable?: boolean; readonly showScanCta?: boolean } = {},
): OutcomeView => ({
  icon: tone === "success" ? "ph-check-circle" : "ph-warning-circle",
  iconTone: tone,
  role: tone === "success" ? "status" : "alert",
  title,
  description,
  retryable: options.retryable ?? false,
  showScanCta: options.showScanCta ?? false,
});

const unavailableOutcome = (locale: Locale): OutcomeView =>
  outcomeSpec(
    "warning",
    m.default_something_went_wrong_59a5c3b3({}, { locale }),
    m.default_something_went_wrong_on_our_end_e14302d9({}, { locale }),
    { retryable: true },
  );

const verifyOutcomeView = (outcome: VerifyOutcome, locale: Locale): OutcomeView => {
  const verifyTitle = m.default_verify_your_email_8c673aad({}, { locale });
  switch (outcome) {
    case "verified":
      return outcomeSpec(
        "success",
        verifyTitle,
        m.default_email_verified_successfully_67d49027({}, { locale }),
      );
    case "verified_legacy":
      return outcomeSpec(
        "success",
        verifyTitle,
        m.default_email_verified_please_submit_a_new_4bc83df5({}, { locale }),
        { showScanCta: true },
      );
    case "expired":
      return outcomeSpec(
        "warning",
        verifyTitle,
        m.default_verification_link_expired_please_request_a_7a372ff9({}, { locale }),
        { showScanCta: true },
      );
    case "invalid":
      return outcomeSpec(
        "warning",
        verifyTitle,
        m.default_invalid_verification_link_b8096f93({}, { locale }),
      );
    case "enqueue_failed":
      return outcomeSpec(
        "warning",
        verifyTitle,
        m.default_email_verified_but_the_report_could_9f6de98c({}, { locale }),
        { retryable: true },
      );
    case "rate_limited":
      return outcomeSpec(
        "warning",
        m.default_too_many_requests_2c627094({}, { locale }),
        m.default_you_ve_submitted_too_many_requests_70e0562f({}, { locale }),
      );
    case "unavailable":
      return unavailableOutcome(locale);
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

const unsubscribeOutcomeView = (outcome: UnsubscribeOutcome, locale: Locale): OutcomeView => {
  const title = m.default_unsubscribe_89b9d2d4({}, { locale });
  switch (outcome) {
    case "unsubscribed":
      return outcomeSpec(
        "success",
        title,
        m.default_you_have_been_unsubscribed_9402e5dd({}, { locale }),
      );
    case "invalid":
      return outcomeSpec(
        "warning",
        title,
        m.default_invalid_unsubscribe_link_85fb05f9({}, { locale }),
      );
    case "unavailable":
      return unavailableOutcome(locale);
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

const LeadConfirmationCard = ({
  icon,
  title,
  description,
  action,
  submitLabel,
  locale,
}: {
  readonly icon: string;
  readonly title: string;
  readonly description: string;
  readonly action: string;
  readonly submitLabel: string;
  readonly locale: Locale;
}): ReactElement => (
  <LeadCardFrame icon={icon} iconTone="neutral" title={title} description={description}>
    <form method="post" action={action}>
      <Button type="submit" variant="primary" size="lg">
        {submitLabel}
      </Button>
    </form>
    <p className="mt-1 text-sm text-base-content/65">
      {m.default_nothing_changes_until_you_confirm_26e27ff8({}, { locale })}
    </p>
  </LeadCardFrame>
);

const LeadOutcomeCard = ({
  view,
  action,
  retryLabel,
  locale,
}: {
  readonly view: OutcomeView;
  readonly action: string;
  readonly retryLabel: string;
  readonly locale: Locale;
}): ReactElement => (
  <LeadCardFrame
    icon={view.icon}
    iconTone={view.iconTone}
    role={view.role}
    title={view.title}
    description={view.description}
  >
    {view.retryable ? (
      <form method="post" action={action}>
        <Button type="submit" variant="primary" size="lg">
          {retryLabel}
        </Button>
      </form>
    ) : null}
    <Button href={`/${locale}/`} variant={view.retryable ? "outline" : "primary"} size="lg">
      {view.showScanCta
        ? m.default_scan_a_website_1240d944({}, { locale })
        : m.web_back_to_home_34c37c0c({}, { locale })}
    </Button>
  </LeadCardFrame>
);

/** Page for `GET` and `POST /:locale/verify/:token`. */
export const VerifyLeadPage = ({
  locale,
  token,
  outcome,
}: {
  readonly locale: Locale;
  readonly token: string;
  readonly outcome: VerifyOutcome | null;
}): ReactElement => {
  const action = actionPath(locale, "verify", token);
  const submitLabel = m.default_verify_email_be04c866({}, { locale });
  return outcome === null ? (
    <LeadConfirmationCard
      icon="ph-envelope-simple-open"
      title={m.default_confirm_your_email_address_c06fff44({}, { locale })}
      description={m.default_confirm_below_to_verify_your_email_df014796({}, { locale })}
      action={action}
      submitLabel={submitLabel}
      locale={locale}
    />
  ) : (
    <LeadOutcomeCard
      view={verifyOutcomeView(outcome, locale)}
      action={action}
      retryLabel={submitLabel}
      locale={locale}
    />
  );
};

/** Page for `GET` and `POST /:locale/unsubscribe/:token`. */
export const UnsubscribeLeadPage = ({
  locale,
  token,
  outcome,
}: {
  readonly locale: Locale;
  readonly token: string;
  readonly outcome: UnsubscribeOutcome | null;
}): ReactElement => {
  const action = actionPath(locale, "unsubscribe", token);
  const submitLabel = m.default_unsubscribe_89b9d2d4({}, { locale });
  return outcome === null ? (
    <LeadConfirmationCard
      icon="ph-envelope-simple"
      title={m.default_unsubscribe_from_isagentready_emails_9cf0f43d({}, { locale })}
      description={m.default_confirm_below_to_stop_all_further_7dc49134({}, { locale })}
      action={action}
      submitLabel={submitLabel}
      locale={locale}
    />
  ) : (
    <LeadOutcomeCard
      view={unsubscribeOutcomeView(outcome, locale)}
      action={action}
      retryLabel={submitLabel}
      locale={locale}
    />
  );
};
