/**
 * The branded HTML shell of an action e-mail. Port of
 * `Isagentready.Emails.Layout.action_email/1` and its primitives. Every
 * value goes through `escapeHtml`, so no text from a site or a person can
 * add markup.
 */
import { m } from "@isagentready/i18n";
import type { Locale } from "@isagentready/i18n";

const FONT_BODY = "'DM Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const FONT_DISPLAY = "'Arial Black','Helvetica Neue',Arial,sans-serif";
const PAGE_BACKGROUND = "#EEEAE3";
const CARD_BACKGROUND = "#FAF9F6";
const BORDER = "#D8D2C8";
const TEXT_PRIMARY = "#1A1D23";
const TEXT_BODY = "#4B5563";
const TEXT_MUTED = "#727B89";
const PRIMARY = "#0F766E";

export type Tone = "neutral" | "primary" | "success" | "warning" | "danger";

const TONE_COLOR: Readonly<Record<Tone, string>> = {
  primary: PRIMARY,
  success: "#167D64",
  warning: "#8A6100",
  danger: "#B13A2A",
  neutral: TEXT_MUTED,
};

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes text for HTML content and attributes. Port of `Phoenix.HTML.html_escape/1`. */
export const escapeHtml = (text: string): string => {
  let result = "";
  for (const character of text) {
    result += ESCAPES[character] ?? character;
  }
  return result;
};

/** The input of `actionEmail`. */
export interface ActionEmail {
  readonly locale: Locale;
  readonly baseUrl: string;
  readonly year: number;
  readonly eyebrow: string;
  readonly title: string;
  readonly body: string;
  readonly report?: {
    readonly score: string;
    readonly grade: string;
    readonly band: Exclude<Tone, "primary">;
    readonly results: { readonly url: string; readonly label: string };
    readonly unsubscribe: { readonly url: string; readonly label: string; readonly suffix: string };
  };
  readonly tone: Tone;
  readonly action?: { readonly url: string; readonly label: string } | undefined;
  readonly preheader?: string | undefined;
}

const eyebrow = (label: string, tone: Tone): string => `
<p style="margin:0 0 14px;font-family:${FONT_BODY};font-size:12px;font-weight:700;line-height:1.2;letter-spacing:0.12em;text-transform:uppercase;color:${TONE_COLOR[tone]};">
  ${escapeHtml(label)}
</p>
`;

const heading = (title: string): string => `
<h1 class="email-heading" style="margin:0 0 18px;font-family:${FONT_DISPLAY};font-size:30px;font-weight:800;line-height:1.12;letter-spacing:-0.025em;color:${TEXT_PRIMARY};">
  ${escapeHtml(title)}
</h1>
`;

const paragraph = (body: string): string => `
<p style="margin:0;font-family:${FONT_BODY};font-size:16px;line-height:1.65;color:${TEXT_BODY};">
  ${escapeHtml(body)}
</p>
`;

const button = (url: string, label: string): string => `
<table class="email-action" role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0;">
  <tr>
    <td align="center" bgcolor="${TEXT_PRIMARY}" style="background-color:${TEXT_PRIMARY};border-radius:999px;">
      <a href="${escapeHtml(url)}" target="_blank" style="display:block;padding:14px 28px;border-radius:999px;font-family:${FONT_BODY};font-size:15px;font-weight:700;line-height:1.2;color:#FFFFFF;text-decoration:none;">
        ${escapeHtml(label)}
      </a>
    </td>
  </tr>
</table>
`;

const fallbackLink = (url: string, locale: Locale): string => `
<div style="margin:24px 0 0;padding:18px 0 0;border-top:1px solid ${BORDER};">
  <p style="margin:0 0 7px;font-family:${FONT_BODY};font-size:12px;line-height:1.5;color:${TEXT_MUTED};">
    ${escapeHtml(m.default_if_the_button_does_not_work_9feca9c3({}, { locale }))}
  </p>
  <a href="${escapeHtml(url)}" style="font-family:${FONT_BODY};font-size:12px;line-height:1.55;color:${PRIMARY};text-decoration:underline;word-break:break-all;overflow-wrap:anywhere;">
    ${escapeHtml(url)}
  </a>
</div>
`;

const isHttpUrl = (url: string): boolean => /^https?:\/\//i.test(url);

/** A complete branded action e-mail. Port of `action_email/1` and `render/3`. */
export const actionEmail = (input: ActionEmail): string => {
  const action =
    input.action === undefined || !isHttpUrl(input.action.url)
      ? ""
      : button(input.action.url, input.action.label) + fallbackLink(input.action.url, input.locale);
  const report = input.report;
  const color = report?.band === "neutral" ? "#475569" : TONE_COLOR[input.tone];
  const content =
    report === undefined
      ? paragraph(input.body)
      : `
    <table role="presentation" width="100%" data-score-band="${report.band}" style="margin:28px 0;">
      <tr><td style="background-color:${PAGE_BACKGROUND};border-left:4px solid ${color};padding:26px;">
        <p style="font-family:${FONT_BODY};color:${TEXT_MUTED};">${escapeHtml(report.grade)}</p>
        <p style="font-family:${FONT_DISPLAY};font-size:42px;color:${color};">${escapeHtml(report.score)}</p>
      </td></tr>
    </table>`;
  const links =
    report === undefined
      ? ""
      : `
    <p><a href="${escapeHtml(report.results.url)}" style="color:${PRIMARY};">${escapeHtml(report.results.label)} &rarr;</a></p>
    <p style="font-size:12px;color:${TEXT_MUTED};"><a href="${escapeHtml(report.unsubscribe.url)}">${escapeHtml(report.unsubscribe.label)}</a> ${escapeHtml(report.unsubscribe.suffix)}</p>`;
  const inner =
    eyebrow(input.eyebrow, input.tone) + heading(input.title) + content + action + links;
  const preheader = escapeHtml(input.preheader ?? input.title);
  const logoUrl = `${input.baseUrl}/favicon-96x96.png`;
  return `<!DOCTYPE html>
<html lang="${escapeHtml(input.locale)}" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${preheader}</title>
  <style>
    @media only screen and (max-width: 620px) {
      .email-shell { padding: 24px 12px !important; }
      .email-content { padding: 30px 24px !important; }
      .email-heading { font-size: 26px !important; }
      .email-action { width: 100% !important; }
      .email-action a { padding-left: 18px !important; padding-right: 18px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:${PAGE_BACKGROUND};font-family:${FONT_BODY};color:${TEXT_PRIMARY};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:${PAGE_BACKGROUND};">
    <tr>
      <td class="email-shell" align="center" style="padding:40px 16px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
          <tr>
            <td style="padding:0 8px 20px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td width="40" valign="middle">
                    <img src="${escapeHtml(logoUrl)}" width="32" height="32" alt="" style="display:block;width:32px;height:32px;border:0;" />
                  </td>
                  <td valign="middle" style="font-family:${FONT_DISPLAY};font-size:17px;line-height:1;letter-spacing:0.035em;color:${TEXT_PRIMARY};">
                    ISAGENTREADY
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="email-content" data-email-tone="${input.tone}" style="background-color:${CARD_BACKGROUND};border:1px solid ${BORDER};border-radius:20px;padding:40px;">
              ${inner}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:20px 16px 0;">
              <p style="margin:0;font-family:${FONT_BODY};font-size:12px;line-height:1.5;color:${TEXT_MUTED};">
                &copy; ${input.year} IsAgentReady.com
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;
};
