/**
 * The page of a pending setup: the proof that the visitor manages the site. Port of
 * `MonitoringComponents.Setup.site_verification_setup/1`.
 */
import { m } from "@isagentready/i18n";
import type { Notice, ProofInstructions } from "@isagentready/monitoring-page/model";
import type { ReactElement } from "react";
import { ConfirmForm } from "./confirm-dialog.tsx";
import { monitoringCopy, noticeText, say, text } from "./copy.ts";
import { displayValue } from "./display.ts";
import { NoticeCard } from "./notice.tsx";
import type { Locale } from "./paths.ts";
import { MethodCards, MethodHelp, ProofSteps } from "./proof.tsx";
import { SetupFrame } from "./setup-steps.tsx";

const copy = monitoringCopy.verification_copy;

/** The second sentence of a notice: what the visitor can check. */
const noticeDetails: Readonly<Record<string, typeof m.web_back_e039167c>> = {
  proof_file_not_found: m.web_check_that_the_file_returns_status_e7ccb928,
  proof_temporarily_unavailable: m.web_the_value_on_this_page_stays_ef9dbe62,
};

/** The notices of a check that did not find the proof. */
const notFoundKeys: ReadonlySet<string> = new Set([
  "proof_record_not_found",
  "proof_file_not_found",
]);

const SetupNotice = ({
  notice,
  locale,
}: {
  readonly notice: Notice;
  readonly locale: Locale;
}): ReactElement => {
  const detail = noticeDetails[notice.key];
  return (
    <NoticeCard
      id={
        notice.kind === "alert" ? "site-verification-error" : "verification-method-switch-warning"
      }
      notice={notice}
    >
      {noticeText(notice.key, locale)}
      {detail !== undefined && (
        <span className="mt-1 block font-normal">{detail({}, { locale })}</span>
      )}
    </NoticeCard>
  );
};

/** The cancel link. With JavaScript, a dialog asks for a confirmation first. */
const CancelSetup = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <ConfirmForm
    action={`/${locale}/monitoring`}
    fields={{ _action: "cancel_setup" }}
    heading={say(copy.cancel_setup, locale)}
    body={say(copy.cancel_confirm, locale)}
    confirm={say(copy.cancel_setup, locale)}
    keep={m.web_keep_setup_b79b0523({}, { locale })}
    trigger={{
      id: "cancel-monitoring-setup",
      tone: "quiet",
      className: "px-0!",
      label: say(copy.cancel_setup, locale),
    }}
  />
);

/** The setup page. */
export const SetupPage = ({
  locale,
  domain,
  instructions,
  notice,
}: {
  readonly locale: Locale;
  readonly domain: string;
  readonly instructions: ProofInstructions | null;
  readonly notice: Notice | null;
}): ReactElement => (
  <SetupFrame
    id="site-verification"
    label={text("complete_monitoring_setup", locale)}
    locale={locale}
    heading={m.web_prove_domain_is_yours_dc034b04({ domain: displayValue(domain) }, { locale })}
    body={m.web_this_confirms_control_not_legal_ownership_c55e962d({}, { locale })}
    current={2}
    copy={copy}
  >
    {notice !== null && <SetupNotice notice={notice} locale={locale} />}
    {instructions === null ? (
      <MethodCards
        locale={locale}
        instructions={null}
        action="check_proof"
        siteId={null}
        headingLevel="h2"
      />
    ) : (
      <ProofSteps
        locale={locale}
        domain={domain}
        instructions={instructions}
        checkAction="check_proof"
        siteId={null}
        notFound={notice !== null && notFoundKeys.has(notice.key)}
      />
    )}
    <MethodHelp id="site-verification-help" locale={locale} />
    <CancelSetup locale={locale} />
  </SetupFrame>
);
