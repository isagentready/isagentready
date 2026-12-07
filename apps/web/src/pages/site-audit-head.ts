import { m } from "@isagentready/i18n";
import { shellSite } from "../shell/context.ts";
import { type Head, pageHead } from "../shell/head.ts";
import { localeUrl } from "../shell/site.ts";

/**
 * The head of every site audit page: `SiteAuditLive` sets the same SEO for
 * the acquisition page and for an order, with `noindex, nofollow`.
 */
export const siteAuditHead = (match: Parameters<typeof pageHead>[0]): Head =>
  pageHead(match, {
    pageTitle: m.web_site_readiness_audit_3fc9d30f(),
    seo: {
      title: m.web_site_readiness_audit_3fc9d30f(),
      robots: "noindex, nofollow",
      url: localeUrl(shellSite(match.context.shell), match.context.locale, "/audits"),
      description: m.default_a_private_site_readiness_report_with_acc67700(),
    },
  });
