import * as Arr from "effect/Array";
import { actionEmail } from "@isagentready/mail/EmailLayout";
import { m, type Locale } from "@isagentready/i18n";
import { MAIL_SENDER, type OutgoingEmail } from "@isagentready/mail/Mailer";

export interface MailContext {
  readonly locale: Locale;
  readonly to: string;
  readonly baseUrl: string;
  readonly year: number;
}
export interface ReportCopy {
  readonly domain: string;
  readonly score: number | null;
  readonly grade: string | null;
  readonly downloadPath: string;
}
export const verificationEmail = (context: MailContext, token: string): OutgoingEmail => {
  const { locale, baseUrl } = context;
  const options = { locale };
  const url = `${baseUrl}/${locale}/verify/${token}`;
  const body = m.default_please_verify_your_email_so_we_b9d90e0d({}, options);
  const title = m.default_verify_email_8fff4b06({}, options);
  return {
    to: context.to,
    from: MAIL_SENDER,
    subject: m.default_verify_your_email_isagentready_com_1f541c19({}, options),
    text: Arr.join(
      [
        m.default_hi_6f6cc7fc({}, options),
        `${body}\n${url}`,
        m.default_this_link_expires_in_24_hours_ed791435({}, options),
        m.default_isagentready_com_3675cac5({}, options),
      ],
      "\n\n",
    ),
    html: actionEmail({
      ...context,
      title,
      action: { url, label: title },
      tone: "primary",
      body: `${body} ${m.default_this_link_expires_in_24_hours_beee21c1({}, options)}`,
      eyebrow: m.default_ai_readiness_report_1fb42c29({}, options),
      preheader: m.default_verify_your_email_to_receive_your_ed60bd7a({}, options),
    }),
  };
};

export const reportEmail = (
  context: MailContext,
  report: ReportCopy,
  token: string,
): OutgoingEmail => {
  const { locale, baseUrl } = context;
  const { domain, score, grade } = report;
  const options = { locale };
  const headline = score !== null && grade !== null ? { score, grade } : null;
  const tone =
    headline === null
      ? "neutral"
      : headline.score >= 70
        ? "success"
        : headline.score >= 40
          ? "warning"
          : "danger";
  const download = baseUrl + report.downloadPath;
  const view = `${baseUrl}/${locale}/scan/${encodeURIComponent(domain)}`;
  const optOut = `${baseUrl}/unsubscribe/${token}`;
  const title = m.default_your_ai_readiness_report_for_domain_9622336a({ domain }, options);
  const evidence =
    headline === null
      ? m.default_score_unavailable_because_stable_core_evidence_0d5c7fed({}, options)
      : m.default_measured_stable_core_coverage_score_100_0c78cf2c(headline, options);
  return {
    to: context.to,
    from: MAIL_SENDER,
    subject: m.default_your_ai_readiness_report_for_domain_80060160({ domain }, options),
    headers: {
      "List-Unsubscribe": `<${optOut}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
    text: Arr.join(
      [
        m.default_hi_6f6cc7fc({}, options),
        title,
        evidence,
        `${m.default_download_your_report_87899b22({}, options)} ${download}`,
        `${m.default_view_full_results_67d52739({}, options)} ${view}`,
        m.default_isagentready_com_3675cac5({}, options),
        `${m.default_unsubscribe_bd870caa({}, options)} ${optOut}`,
      ],
      "\n\n",
    ),
    html: actionEmail({
      ...context,
      title,
      body: evidence,
      tone,
      action: { url: download, label: m.default_download_pdf_report_2d6d33b1({}, options) },
      preheader:
        headline === null
          ? m.default_your_report_for_domain_is_ready_e9b25932({ domain }, options)
          : m.default_your_report_for_domain_is_ready_4244474c(
              { domain, score: headline.score },
              options,
            ),
      eyebrow: m.default_your_report_is_ready_8edfcf15({}, options),
      report: {
        score:
          headline === null
            ? m.default_score_unavailable_ec5089d1({}, options)
            : m.default_score_100_19ce95a6(headline, options),
        grade:
          headline === null ? "" : m.default_methodology_grade_grade_c8079421(headline, options),
        band: tone,
        results: { url: view, label: m.default_view_full_results_online_f163bf3c({}, options) },
        unsubscribe: {
          url: optOut,
          label: m.default_unsubscribe_89b9d2d4({}, options),
          suffix: m.default_from_future_emails_3f64449f({}, options),
        },
      },
    }),
  };
};
