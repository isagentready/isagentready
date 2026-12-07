/**
 * The answer of a report download link that gives no PDF. Phoenix redirected to the home page
 * with a flash message. The web shell has no flash, and a page of the router would hold the
 * path, so the token, in its head, its router state and its analytics. This module renders the
 * message as its own document with the site stylesheet: no router, no script, no token.
 */
import { isLocale, type Locale } from "@isagentready/i18n";
import { renderToString } from "react-dom/server";
import { ReportLinkFailure } from "../pages/report-link.tsx";
import stylesheet from "../styles.css?url";

const titleOf = (html: string): string => /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1] ?? "";

/** The document of a failed link, with its status and the private headers. */
export const reportLinkDocument = (locale: string, status: 404 | 410 | 503): Response => {
  const lang: Locale = isLocale(locale) ? locale : "en";
  const body = renderToString(<ReportLinkFailure locale={lang} status={status} />);
  return new Response(
    `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${titleOf(body)}</title><link rel="stylesheet" href="${stylesheet}"></head><body><main id="main-content">${body}</main></body></html>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
      },
    },
  );
};
