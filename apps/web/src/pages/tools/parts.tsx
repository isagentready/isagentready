/**
 * The parts that each free tool page shares. A port of `IsagentreadyWeb.ToolPage`:
 * the head with the JSON-LD of a tool, the breadcrumb and the title, the
 * failure notices and the full scan call to action.
 */
import { m } from "@isagentready/i18n";
import { Button } from "@isagentready/ui/core/button";
import { useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { breadcrumbList, pageHead, type Head } from "../../shell/head.ts";
import { scanPath } from "../../shell/page-nav.ts";
import { localeUrl, siteBaseUrl } from "../../shell/site.ts";
import { PageIntro, type PageIntroProps } from "../page-intro.tsx";
import { catalogTool, scanCtaDescription, type FailureNotice, type ToolKey } from "./copy.ts";

type HeadMatch = { readonly context: PageContext; readonly pathname: string };

/**
 * `ToolPage.put_seo/4`: the title, the canonical URL, a `BreadcrumbList`
 * (home, tools, tool) and a `WebApplication`.
 */
export const toolHead = (
  match: HeadMatch,
  key: ToolKey,
  title: string,
  description: string,
): Head => {
  const { locale } = match.context;
  const site = shellSite(match.context.shell);
  const tool = catalogTool(key);
  const url = localeUrl(site, locale, tool.path);
  return pageHead(match, {
    pageTitle: title,
    seo: {
      title,
      description,
      url,
      jsonLd: [
        breadcrumbList([
          [m.default_home_5f47dfe0(), localeUrl(site, locale, "/")],
          [m.default_tools_80ca776a(), localeUrl(site, locale, "/tools")],
          [tool.title(), url],
        ]),
        {
          "@type": "WebApplication",
          name: title,
          description,
          url,
          inLanguage: locale,
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Any",
          isAccessibleForFree: true,
          offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
          provider: { "@id": `${siteBaseUrl(site)}/#organization` },
        },
      ],
    },
  });
};

/** The surface of a card on a tool page. */
export const toolCardClass =
  "rounded-2xl border border-border bg-base-200 p-4 sm:rounded-[20px] sm:p-7";

/** The heading above a result. */
export const resultHeadingClass =
  "font-display text-[26px] leading-[30px] font-extrabold tracking-[-0.03em] break-words text-base-content sm:text-4xl sm:leading-10 sm:tracking-[-0.02em]";

/** The breadcrumb, the title and the introduction of a tool page. */
export const ToolIntro = ({
  locale,
  tool,
  headingId,
  title,
  intro,
  leadBeside,
}: {
  readonly locale: string;
  readonly tool: ToolKey;
  readonly headingId: string;
  readonly title: string;
  readonly intro: string;
  readonly leadBeside?: PageIntroProps["leadBeside"];
}): ReactElement => (
  <PageIntro
    trail={[
      { label: m.default_home_5f47dfe0(), href: `/${locale}/` },
      { label: m.default_tools_80ca776a(), href: `/${locale}/tools` },
    ]}
    current={catalogTool(tool).title()}
    headingId={headingId}
    title={title}
    lead={intro}
    leadBeside={leadBeside}
  />
);

/** The form error below the form, as `<.form_error>`. */
export const ToolFormError = ({
  id,
  notice,
}: {
  readonly id: string;
  readonly notice: FailureNotice | null;
}): ReactElement | null =>
  notice?.placement === "form" ? (
    <p
      id={`${id}-error`}
      role="alert"
      className="flex items-start gap-2 text-sm leading-5 font-medium text-score-low-text"
    >
      <span className="ph-warning-circle-bold mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{notice.text}</span>
    </p>
  ) : null;

/** The warning callout, for a failure of the site. */
export const ToolFailureCallout = ({
  id,
  notice,
}: {
  readonly id: string;
  readonly notice: FailureNotice | null;
}): ReactElement | null =>
  notice?.placement === "callout" ? (
    <div
      role="note"
      className="flex items-start gap-2.5 rounded-[14px] border border-score-mid bg-score-mid-tint p-3.5 sm:rounded-[12px] sm:border-score-mid/50"
    >
      <span
        className="ph-warning-bold mt-px size-[18px] shrink-0 text-score-mid-text"
        aria-hidden="true"
      />
      <p
        id={id}
        className="min-w-0 text-sm leading-5 break-words text-base-content sm:font-medium sm:text-[#5c3a06] sm:dark:text-score-mid-text"
      >
        {notice.text}
      </p>
    </div>
  ) : null;

/** The count of the items of a bounded list that the page does not show. */
export const HiddenItems = ({ count }: { readonly count: number }): ReactElement | null =>
  count > 0 ? (
    <p className="border-t border-border pt-3 text-sm leading-5 text-muted">
      {m.web_count_more_item_is_not_shown_28c4d3cf({ count })}
    </p>
  ) : null;

/**
 * Where the scan card sits. `wide` is a row below the content. `aside` is a narrow card next to
 * a result. A phone shows both as the same stacked card.
 */
type CtaPlacement = "wide" | "aside";

const ctaClasses: Readonly<
  Record<
    CtaPlacement,
    {
      readonly card: string;
      readonly title: string;
      readonly text: string;
      readonly button: string;
    }
  >
> = {
  wide: {
    card: "sm:flex-row sm:items-center sm:justify-between sm:gap-8 sm:px-9 sm:py-8",
    title: "sm:text-[28px] sm:leading-8",
    text: "sm:text-[15px] sm:leading-6",
    button: "sm:w-auto sm:min-h-[52px] sm:px-6 sm:text-base sm:leading-5",
  },
  aside: {
    card: "sm:p-6",
    title: "sm:font-body sm:text-lg sm:leading-6 sm:font-bold sm:tracking-normal",
    text: "sm:leading-[160%]",
    button: "sm:w-full",
  },
};

/**
 * `ToolPage.scan_cta/1`. With a domain, the button starts the full scan of
 * that domain: without JavaScript the form posts `scan[url]` to
 * `/:locale/scan`, as the scan form of the shell does; with JavaScript the
 * page navigates to the scan page. Without a domain, a link goes to the scan
 * form on the home page.
 */
export const ToolScanCta = ({
  id,
  locale,
  domain,
  tool,
  checkpointCount,
  placement = "wide",
}: {
  readonly id: string;
  readonly locale: string;
  readonly domain: string | null;
  readonly tool: ToolKey;
  readonly checkpointCount: number;
  readonly placement?: CtaPlacement | undefined;
}): ReactElement => {
  const navigate = useNavigate();
  const classes = ctaClasses[placement];
  const buttonClass = `w-full text-sm leading-[18px] font-semibold sm:font-bold ${classes.button}`;
  const aside = placement === "aside";
  const domainTitle = domain === null ? null : m.default_check_all_of_domain_74c21488({ domain });
  return (
    <section
      id={id}
      // Before a result for a domain, the tool form stays the strongest element of the page.
      data-layout={domain === null ? "inline" : "split"}
      className={`flex flex-col gap-3 rounded-[20px] border border-border bg-base-200 p-5 ${classes.card}`}
    >
      <div className="flex min-w-0 max-w-[680px] flex-col gap-3 sm:gap-2.5">
        <h2
          className={`font-display text-[22px] leading-[26px] font-extrabold tracking-[-0.02em] break-words text-base-content ${classes.title}`}
        >
          {aside || domainTitle === null
            ? m.default_see_the_full_ai_readiness_picture_e09c825a()
            : domainTitle}
        </h2>
        <p className={`text-sm leading-[21px] text-muted ${classes.text}`}>
          {scanCtaDescription(tool, checkpointCount)}
        </p>
      </div>
      {domain === null ? (
        <Button
          href={`/${locale}/`}
          variant="outline"
          icon="ph-scan-bold"
          className={`${buttonClass} shrink-0 border-(--field-border)! sm:border-[1.5px]! sm:border-primary! sm:text-primary sm:hover:bg-primary sm:hover:text-primary-content sm:[&>.ph-scan-bold]:hidden`}
        >
          {m.default_scan_a_website_1240d944()}
        </Button>
      ) : (
        <form
          action={`/${locale}/scan`}
          method="post"
          className="shrink-0"
          onSubmit={(event) => {
            event.preventDefault();
            void navigate({ href: scanPath(locale, domain) });
          }}
        >
          <input type="hidden" name="scan[url]" value={domain} />
          <Button
            type="submit"
            variant="primary"
            icon={aside ? undefined : "ph-scan-bold"}
            className={`h-auto py-2.5 ${buttonClass}`}
          >
            {aside && domainTitle !== null ? domainTitle : m.default_run_the_full_scan_039d5dbd()}
          </Button>
        </form>
      )}
    </section>
  );
};
