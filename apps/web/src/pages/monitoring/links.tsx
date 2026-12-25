/**
 * The pages of the e-mail links and of the legacy migration. Port of the
 * templates of `MonitoringAccessHTML` (`show`, `invalid`, `legacy`,
 * `legacy_accepted`) and of the pages of `MonitoringEmailController`.
 *
 * The confirmation form posts without a token: the server reads it from the
 * link cookie. A link of an older e-mail has the token in the URL fragment;
 * then the script of the page (`LinkFragment`) copies it to the form.
 */
import { m } from "@isagentready/i18n";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { type ReactElement, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { linkText, text } from "./copy.ts";
import { TextField } from "./fields.tsx";
import {
  ActionButton,
  ActionLink,
  CardActions,
  CardPage,
  inlineLinkClass,
  sectionTitle,
} from "./parts.tsx";
import { pageHead, type Head } from "../../shell/head.ts";
import { decodeAsciiToken, type LinkKind, linkPath, type Locale } from "./paths.ts";
import type { LinkOutcome } from "./route-data.ts";

const titles = (kind: LinkKind, locale: Locale): string =>
  kind === "access"
    ? linkText.confirmHeading(locale)
    : kind === "email"
      ? linkText.confirmEmail(locale)
      : linkText.confirmRecovery(locale);

export const confirmationHeadFor =
  (kind: LinkKind) =>
  ({ match }: { readonly match: Parameters<typeof pageHead>[0] }): Head =>
    pageHead(match, {
      pageTitle: titles(kind, match.context.locale),
      seo: { robots: "noindex, nofollow" },
    });

const cardText = "text-sm leading-[22px] text-muted";

/**
 * Copies a token from the URL fragment to the hidden field and calls
 * `onRead`, so the page enables the button or explains why not. The fragment never reaches the
 * server or a referrer; the script removes it from the address bar. A port
 * of `assets/js/monitoring-access.mjs`, which also reads a later hash change.
 */
const LinkFragment = ({
  field,
  onRead,
}: {
  readonly field: string;
  readonly onRead: (found: boolean) => void;
}): ReactElement => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const read = (): void => {
      const match = /(?:^#|&)token=([^&]+)/.exec(window.location.hash);
      const input = ref.current;
      const decoded =
        match?.[1] === undefined ? null : decodeAsciiToken(match[1].replaceAll("+", " "));
      if (decoded !== null && input !== null) {
        input.value = decoded;
      }
      onRead(decoded !== null);
      if (match !== null) {
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}`,
        );
      }
    };
    read();
    window.addEventListener("hashchange", read, { passive: true });
    return (): void => window.removeEventListener("hashchange", read);
  }, [onRead]);
  return <input ref={ref} type="hidden" name={field} />;
};

/**
 * The confirmation of a link. Port of `show.html.heex` and `confirmation_form/2`.
 * As in Phoenix, the button stays disabled until the page has a token: in the
 * link cookie (`ready`) or in the URL fragment of an older e-mail.
 */
export const LinkConfirmation = ({
  kind,
  locale,
  action,
  ready,
}: {
  readonly kind: LinkKind;
  readonly locale: Locale;
  readonly action: string;
  /** True when the link cookie of this request holds a token of this kind. */
  readonly ready: boolean;
}): ReactElement => {
  const [fragment, setFragment] = useState<"unread" | "token" | "missing">("unread");
  const enable = useCallback((found: boolean): void => {
    setFragment((known) => (found || known === "token" ? "token" : "missing"));
  }, []);
  const enabled = ready || fragment === "token";
  return (
    <CardPage headingId="monitoring-access-heading">
      <h1 id="monitoring-access-heading" className={sectionTitle}>
        {titles(kind, locale)}
      </h1>
      <p id="monitoring-access-description" className={cardText}>
        {kind === "access" ? linkText.confirmBody(locale) : linkText.notChangedYet(locale)}
      </p>
      <p className="text-xs leading-[18px] text-muted">{linkText.singleUse(locale)}</p>
      {!enabled && fragment === "missing" && (
        <>
          <p role="status" className={cardText}>
            {m.web_the_link_arrived_without_its_private_9795c636({}, { locale })}
          </p>
          <a
            href={`/${locale}/monitoring`}
            className={`${inlineLinkClass} self-start text-sm leading-5`}
          >
            {linkText.requestLink(locale)}
          </a>
        </>
      )}
      {!ready && (
        <noscript>
          <p
            role="alert"
            className="rounded-[12px] border border-score-mid/60 bg-score-mid-tint p-3 text-[13px] leading-[19px] font-semibold"
          >
            {linkText.javascriptRequired(locale)}
          </p>
        </noscript>
      )}
      <form method="post" action={action}>
        <LinkFragment
          field={kind === "access" ? "access_token" : "confirmation_token"}
          onRead={enable}
        />
        <CardActions>
          <ActionButton
            type="submit"
            disabled={!enabled}
            aria-describedby="monitoring-access-description"
          >
            {kind === "access" ? linkText.confirmButton(locale) : titles(kind, locale)}
          </ActionButton>
        </CardActions>
      </form>
    </CardPage>
  );
};

/** The page of a link that does not work. Port of `invalid.html.heex`. */
export const InvalidLink = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <CardPage headingId="monitoring-invalid-heading">
    <h1 id="monitoring-invalid-heading" className={sectionTitle}>
      {linkText.invalidHeading(locale)}
    </h1>
    <p className={cardText}>{linkText.invalidBody(locale)}</p>
    <p className="text-xs leading-[18px] text-muted">{linkText.nothingChanged(locale)}</p>
    <CardActions>
      <ActionLink href={`/${locale}/monitoring`}>{linkText.requestLink(locale)}</ActionLink>
    </CardActions>
  </CardPage>
);

const ResultPage = ({
  title,
  alert = false,
  children,
}: {
  readonly title: string;
  readonly alert?: boolean;
  readonly children: ReactNode;
}): ReactElement => (
  <CardPage headingId="monitoring-link-result">
    <h1 id="monitoring-link-result" role={alert ? "alert" : undefined} className={sectionTitle}>
      {title}
    </h1>
    {children}
  </CardPage>
);

/** The one-time management token of a confirmed recovery. */
const RecoveredToken = ({
  token,
  locale,
}: {
  readonly token: string;
  readonly locale: Locale;
}): ReactElement => (
  <>
    <p className={cardText}>{m.web_copy_your_one_time_management_token_98bfd98c({}, { locale })}</p>
    <div data-copy-feedback="" className="rounded-[14px] bg-ink p-4 text-ink-content">
      <p className="font-mono text-xs leading-4 font-medium text-[#A3AAB9]">
        {linkText.managementToken(locale)}
      </p>
      <div className="mt-2 flex min-w-0 items-center gap-3">
        <span className="min-w-0 flex-1 font-mono text-sm leading-5 break-all">
          <code>{token}</code>
        </span>
        <CopyButton
          text={token}
          label={linkText.managementToken(locale)}
          size="sm"
          variant="default"
          data-copy-success={text("verification_copy_success", locale)}
          data-copy-failure={text("verification_copy_failed", locale)}
        />
      </div>
      <p data-copy-error="" aria-hidden="true" className="mt-1 hidden text-xs font-medium" />
    </div>
  </>
);

/** The result of a link post that is not a session. */
export const LinkResult = ({
  answer,
  kind,
  locale,
}: {
  readonly answer: LinkOutcome | null;
  readonly kind: LinkKind;
  readonly locale: Locale;
}): ReactElement => {
  const home = `/${locale}/monitoring`;
  if (answer === "rate_limited") {
    return (
      <ResultPage title={text("rate_limited_request", locale)} alert>
        <CardActions>
          <ActionLink href={home}>{m.web_back_to_monitoring_bf25a442({}, { locale })}</ActionLink>
        </CardActions>
      </ResultPage>
    );
  }
  if (answer === "unavailable") {
    return (
      <ResultPage
        title={m.web_monitoring_is_temporarily_unavailable_aad978b1({}, { locale })}
        alert
      >
        <p className={cardText}>
          {m.default_something_went_wrong_please_try_again_d3709005({}, { locale })}
        </p>
        <CardActions>
          {/* The cookie still holds the link, so its page can ask for the confirmation again. */}
          <ActionLink href={linkPath(kind, locale)}>
            {m.web_try_again_79dded10({}, { locale })}
          </ActionLink>
        </CardActions>
      </ResultPage>
    );
  }
  switch (answer?._tag) {
    case "Verified":
      return (
        <ResultPage title={linkText.emailVerified(locale)}>
          <CardActions>
            <ActionLink href={home}>{linkText.confirmButton(locale)}</ActionLink>
          </CardActions>
        </ResultPage>
      );
    case "Recovered":
      return (
        <ResultPage title={m.web_recovery_confirmed_0af63046({}, { locale })}>
          <RecoveredToken token={answer.managementToken} locale={locale} />
          <CardActions>
            <ActionLink href={home}>{m.web_back_to_monitoring_bf25a442({}, { locale })}</ActionLink>
          </CardActions>
        </ResultPage>
      );
    default:
      return <InvalidLink locale={locale} />;
  }
};

const LegacyAccepted = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <CardPage headingId="monitoring-legacy-heading">
    <span className="flex size-11 items-center justify-center rounded-[12px] bg-score-high-tint text-score-high-text">
      <span className="ph-envelope-simple-bold size-[22px]" aria-hidden="true" />
    </span>
    <h1 id="monitoring-legacy-heading" className={sectionTitle}>
      {linkText.checkEmail(locale)}
    </h1>
    <p role="status" className={cardText}>
      {linkText.legacyAccepted(locale)}
    </p>
    <CardActions>
      <ActionLink href={`/${locale}/monitoring`} tone="outline">
        {m.web_back_to_monitoring_bf25a442({}, { locale })}
      </ActionLink>
    </CardActions>
  </CardPage>
);

/** The legacy migration. Port of `legacy.html.heex` and `legacy_accepted.html.heex`. */
export const LegacyAccess = ({
  locale,
  action,
  state,
}: {
  readonly locale: Locale;
  readonly action: string;
  readonly state: "form" | "accepted" | "invalid_email" | "missing";
}): ReactElement =>
  state === "accepted" ? (
    <LegacyAccepted locale={locale} />
  ) : (
    <CardPage headingId="monitoring-legacy-heading">
      <h1 id="monitoring-legacy-heading" className={sectionTitle}>
        {linkText.legacyHeading(locale)}
      </h1>
      <p className={cardText}>{linkText.legacyBody(locale)}</p>
      <p className={cardText}>{linkText.legacyReplaces(locale)}</p>
      {state === "missing" && (
        <p
          role="alert"
          className="flex items-start gap-2 text-[13px] leading-[18px] font-semibold text-score-low-text"
        >
          <span className="ph-warning-circle-bold mt-px size-4 shrink-0" aria-hidden="true" />
          {linkText.legacyMissing(locale)}
        </p>
      )}
      <form method="post" action={action} className="flex flex-col gap-4">
        <TextField
          id="legacy-email"
          name="email"
          type="email"
          size="card"
          label={linkText.emailAddress(locale)}
          value=""
          error={state === "invalid_email" ? linkText.invalidEmail(locale) : undefined}
        />
        <TextField
          id="legacy-management-token"
          name="management_token"
          type="password"
          size="card"
          label={linkText.managementToken(locale)}
          value=""
          error={undefined}
          autoComplete="off"
        />
        <CardActions>
          <ActionButton type="submit">{linkText.legacyContinue(locale)}</ActionButton>
        </CardActions>
      </form>
    </CardPage>
  );
