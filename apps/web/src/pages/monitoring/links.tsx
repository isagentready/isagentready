/**
 * The pages of the e-mail links and of the legacy migration. Port of the
 * templates of `MonitoringAccessHTML` (`show`, `invalid`, `legacy`,
 * `legacy_accepted`) and of the pages of `MonitoringEmailController`.
 *
 * The confirmation form posts without a token: the server reads it from the
 * link cookie. A link of an older e-mail has the token in the URL fragment;
 * then the script of the page (`LinkFragment`) copies it to the form.
 */
import type { LinkAnswer } from "@isagentready/monitoring-page/model";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { Button } from "@isagentready/ui/core/button";
import { FormInput } from "@isagentready/ui/forms/form-input";
import { type ReactElement, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { linkText, monitoringCopy, say, text } from "./copy.ts";

import { pageHead, type Head } from "../../shell/head.ts";
import { decodeAsciiToken, type LinkKind, type Locale } from "./paths.ts";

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

const Frame = ({
  tone,
  labelledBy,
  children,
}: {
  readonly tone: "primary" | "warning";
  readonly labelledBy: string;
  readonly children: ReactNode;
}): ReactElement => (
  <section
    aria-labelledby={labelledBy}
    className="min-h-[calc(100svh-6rem)] px-5 py-10 sm:grid sm:place-items-center sm:px-8 sm:py-16"
  >
    <div className="mx-auto w-full max-w-xl overflow-hidden rounded-[2rem] border border-base-content/10 bg-base-100 shadow-lg">
      <div
        className={
          tone === "primary"
            ? "h-1.5 bg-gradient-to-r from-primary via-secondary to-accent"
            : "h-1.5 bg-warning"
        }
      />
      <div className="p-6 sm:p-10">{children}</div>
    </div>
  </section>
);

/**
 * Copies a token from the URL fragment to the hidden field and calls
 * `onToken`, so the page enables the button. The fragment never reaches the
 * server or a referrer; the script removes it from the address bar. A port
 * of `assets/js/monitoring-access.mjs`, which also reads a later hash change.
 */
const LinkFragment = ({
  field,
  onToken,
}: {
  readonly field: string;
  readonly onToken: () => void;
}): ReactElement => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const read = (): void => {
      const match = /(?:^#|&)token=([^&]+)/.exec(window.location.hash);
      const input = ref.current;
      if (match?.[1] !== undefined && input !== null) {
        const decoded = decodeAsciiToken(match[1].replaceAll("+", " "));
        if (decoded !== null) {
          input.value = decoded;
          onToken();
        }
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
  }, [onToken]);
  return <input ref={ref} type="hidden" name={field} />;
};

/** The shield of the confirmation page. A copy of the inline SVG of `show.html.heex`. */
const ShieldIcon = (): ReactElement => (
  <div
    className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"
    aria-hidden="true"
  >
    <svg viewBox="0 0 24 24" fill="none" className="size-6" stroke="currentColor" strokeWidth="2">
      <path d="M12 3 5 6v5c0 4.6 2.9 8 7 10 4.1-2 7-5.4 7-10V6l-7-3Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  </div>
);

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
  const [fragmentToken, setFragmentToken] = useState(false);
  const enable = useCallback((): void => setFragmentToken(true), []);
  const enabled = ready || fragmentToken;
  return (
    <Frame tone="primary" labelledBy="monitoring-access-heading">
      <ShieldIcon />
      <p className="mt-6 text-xs font-bold uppercase tracking-[0.14em] text-primary">
        {linkText.privateAccess(locale)}
      </p>
      <h1
        id="monitoring-access-heading"
        className="mt-3 font-display text-3xl font-extrabold leading-tight sm:text-4xl"
      >
        {titles(kind, locale)}
      </h1>
      <p
        id="monitoring-access-description"
        className="mt-4 text-base leading-relaxed text-base-content/70 sm:text-lg"
      >
        {kind === "access" ? linkText.confirmBody(locale) : linkText.notChangedYet(locale)}
      </p>
      <form method="post" action={action} className="mt-8">
        <LinkFragment
          field={kind === "access" ? "access_token" : "confirmation_token"}
          onToken={enable}
        />
        <Button
          type="submit"
          variant="primary"
          fullWidth
          disabled={!enabled}
          aria-describedby="monitoring-access-description"
        >
          {kind === "access" ? linkText.confirmButton(locale) : titles(kind, locale)}
        </Button>
      </form>
      {!ready && (
        <noscript>
          <p
            role="alert"
            className="mt-5 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-base-content/75"
          >
            {linkText.javascriptRequired(locale)}
          </p>
        </noscript>
      )}
      <p className="mt-5 flex items-start gap-2 text-sm leading-relaxed text-base-content/70">
        <span aria-hidden="true">&#128274;</span>
        <span>{linkText.singleUse(locale)}</span>
      </p>
    </Frame>
  );
};

/** The page of a link that does not work. Port of `invalid.html.heex`. */
export const InvalidLink = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <Frame tone="warning" labelledBy="monitoring-invalid-heading">
    <p className="text-xs font-bold uppercase tracking-[0.14em] text-base-content/70">
      {linkText.privateAccess(locale)}
    </p>
    <h1
      id="monitoring-invalid-heading"
      className="mt-3 font-display text-3xl font-extrabold leading-tight sm:text-4xl"
    >
      {linkText.invalidHeading(locale)}
    </h1>
    <p className="mt-4 text-base leading-relaxed text-base-content/70 sm:text-lg">
      {linkText.invalidBody(locale)}
    </p>
    <Button href={`/${locale}/monitoring`} variant="primary" fullWidth className="mt-8">
      {linkText.requestLink(locale)}
    </Button>
    <p className="mt-5 text-center text-sm text-base-content/70">
      {linkText.nothingChanged(locale)}
    </p>
  </Frame>
);

/** The result of a link post that is not a session. */
export const LinkResult = ({
  answer,
  locale,
}: {
  readonly answer: LinkAnswer | "rate_limited" | null;
  readonly locale: Locale;
}): ReactElement => {
  if (answer === null) {
    return <InvalidLink locale={locale} />;
  }
  if (answer === "rate_limited") {
    return (
      <Frame tone="warning" labelledBy="monitoring-link-result">
        <h1
          id="monitoring-link-result"
          role="alert"
          className="font-display text-3xl font-extrabold"
        >
          {text("rate_limited_request", locale)}
        </h1>
        <Button href={`/${locale}/monitoring`} variant="primary" fullWidth className="mt-8">
          {linkText.monitoring(locale)}
        </Button>
      </Frame>
    );
  }
  switch (answer._tag) {
    case "Verified":
      return (
        <Frame tone="primary" labelledBy="monitoring-link-result">
          <h1 id="monitoring-link-result" className="font-display text-3xl font-extrabold">
            {linkText.emailVerified(locale)}
          </h1>
          <Button href={`/${locale}/monitoring`} variant="primary" fullWidth className="mt-8">
            {linkText.monitoring(locale)}
          </Button>
        </Frame>
      );
    case "Recovered":
      return (
        <Frame tone="primary" labelledBy="monitoring-link-result">
          <h1 id="monitoring-link-result" className="font-display text-3xl font-extrabold">
            {linkText.confirmRecovery(locale)}
          </h1>
          <div
            data-copy-feedback=""
            className="mt-6 rounded-2xl border border-base-300/60 bg-base-200/60 px-4 py-3"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.1em] text-base-content/70">
              {linkText.managementToken(locale)}
            </p>
            <div className="mt-1.5 flex min-w-0 items-center gap-3">
              <span className="min-w-0 flex-1 break-all text-sm font-semibold text-base-content">
                <code>{answer.managementToken}</code>
              </span>
              <CopyButton
                text={answer.managementToken}
                label={linkText.managementToken(locale)}
                size="sm"
                variant="default"
                data-copy-success={text("verification_copy_success", locale)}
                data-copy-failure={say(monitoringCopy.verification_copy.copy_failed, locale)}
              />
            </div>
            <p data-copy-status="" role="status" aria-live="polite" className="sr-only" />
            <p
              data-copy-error=""
              role="alert"
              className="mt-1 hidden text-xs font-medium text-error-strong"
            />
          </div>
          <Button href={`/${locale}/monitoring`} variant="primary" fullWidth className="mt-8">
            {linkText.monitoring(locale)}
          </Button>
        </Frame>
      );
    default:
      return <InvalidLink locale={locale} />;
  }
};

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
    <section className="mx-auto w-full max-w-xl px-6 py-16">
      <h1 className="font-display text-3xl font-extrabold">{linkText.checkEmail(locale)}</h1>
      <p role="status" className="mt-4">
        {linkText.legacyAccepted(locale)}
      </p>
    </section>
  ) : (
    <section className="mx-auto w-full max-w-xl px-6 py-16">
      <h1 className="font-display text-3xl font-extrabold">{linkText.legacyHeading(locale)}</h1>
      <p className="mt-4">{linkText.legacyBody(locale)}</p>
      <form method="post" action={action} className="mt-8 space-y-4">
        <FormInput
          id="legacy-email"
          name="email"
          type="email"
          label={linkText.emailAddress(locale)}
          required
          autoComplete="email"
          inputMode="email"
          error={state === "invalid_email" ? linkText.invalidEmail(locale) : undefined}
        />
        <FormInput
          id="legacy-management-token"
          name="management_token"
          type="password"
          label={linkText.managementToken(locale)}
          required
          autoComplete="off"
        />
        {state === "missing" && (
          <p role="alert" className="alert alert-error">
            {linkText.legacyMissing(locale)}
          </p>
        )}
        <Button type="submit" variant="primary">
          {linkText.legacyContinue(locale)}
        </Button>
      </form>
    </section>
  );
