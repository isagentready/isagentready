/**
 * The parts that each free tool page shares. A port of `IsagentreadyWeb.ToolPage`:
 * the head with the JSON-LD of a tool, the back link and the title, the
 * failure notices and the full scan call to action.
 */
import { PageHeader } from "@isagentready/ui/core/header";
import { m } from "@isagentready/i18n";
import { Callout } from "@isagentready/ui/atoms/callout";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Button } from "@isagentready/ui/core/button";
import { CtaCard } from "@isagentready/ui/features/cta-card";
import { FormError } from "@isagentready/ui/forms/shared";
import { useNavigate } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { breadcrumbList, pageHead, type Head } from "../../shell/head.ts";
import { scanPath } from "../../shell/page-nav.ts";
import { localeUrl, siteBaseUrl } from "../../shell/site.ts";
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

/** The back link, the title and the introduction of a tool page. */
export const ToolIntro = ({
  locale,
  headingId,
  title,
  intro,
}: {
  readonly locale: string;
  readonly headingId: string;
  readonly title: string;
  readonly intro: string;
}): ReactElement => (
  <PageHeader
    id={headingId}
    kicker={
      <TextLink href={`/${locale}/tools`} icon="ph-arrow-left">
        {m.default_all_tools_186e37dd()}
      </TextLink>
    }
    lead={intro}
  >
    {title}
  </PageHeader>
);

/** The form error below the form, as `<.form_error>`. */
export const ToolFormError = ({
  id,
  notice,
}: {
  readonly id: string;
  readonly notice: FailureNotice | null;
}): ReactElement | null =>
  notice?.placement === "form" ? <FormError id={id} error={notice.text} className="mt-3" /> : null;

/** The warning callout below the card, for a failure of the site. */
export const ToolFailureCallout = ({
  id,
  notice,
}: {
  readonly id: string;
  readonly notice: FailureNotice | null;
}): ReactElement | null =>
  notice?.placement === "callout" ? (
    <Callout type="warning" className="mt-8">
      <p id={id}>{notice.text}</p>
    </Callout>
  ) : null;

/** The count of the items of a bounded list that the page does not show. */
export const HiddenItems = ({ count }: { readonly count: number }): ReactElement | null =>
  count > 0 ? (
    <p className="mt-3 text-sm text-base-content/70">
      {m.web_count_more_item_is_not_shown_28c4d3cf({ count })}
    </p>
  ) : null;

const sampleButtonClass = [
  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium",
  "border border-base-content/12 bg-base-100 text-base-content/80",
  "hover:border-primary/40 hover:text-base-content transition-colors duration-200 cursor-pointer",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
].join(" ");

type ToolSample = {
  readonly id: string;
  readonly label: string;
  readonly body: string;
};

/** One-click sample preset buttons above a tool paste field. */
export const ToolSampleBar = ({
  heading,
  samples,
  attribute,
  onSelect,
}: {
  readonly heading: string;
  readonly samples: ReadonlyArray<ToolSample>;
  readonly attribute: "data-robots-sample" | "data-schema-sample";
  readonly onSelect: (body: string) => void;
}): ReactElement => (
  <div className="flex flex-wrap items-center gap-2">
    <span className="text-xs font-medium text-base-content/65">{heading}</span>
    {samples.map((preset) => (
      <button
        key={preset.id}
        type="button"
        {...{ [attribute]: preset.id }}
        className={sampleButtonClass}
        onClick={() => onSelect(preset.body)}
      >
        <span className="ph-sparkle-bold size-3.5 text-primary" aria-hidden="true" />
        <span>{preset.label}</span>
      </button>
    ))}
  </div>
);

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
}: {
  readonly id: string;
  readonly locale: string;
  readonly domain: string | null;
  readonly tool: ToolKey;
  readonly checkpointCount: number;
}): ReactElement => {
  const navigate = useNavigate();
  const action: ReactNode =
    domain === null ? (
      <Button href={`/${locale}/`} variant="outline" icon="ph-scan-bold">
        {m.default_scan_a_website_1240d944()}
      </Button>
    ) : (
      <form
        action={`/${locale}/scan`}
        method="post"
        onSubmit={(event) => {
          event.preventDefault();
          void navigate({ href: scanPath(locale, domain) });
        }}
      >
        <input type="hidden" name="scan[url]" value={domain} />
        <Button type="submit" variant="primary" size="lg" icon="ph-scan-bold">
          {m.default_run_the_full_scan_039d5dbd()}
        </Button>
      </form>
    );
  return (
    <CtaCard
      id={id}
      editorial
      // Before a result for a domain, the tool form stays the strongest element of the page.
      layout={domain === null ? "inline" : "split"}
      className="mt-12"
      badgeIcon="ph-scan-duotone"
      badgeText={m.default_full_scan_20f657ef()}
      title={
        domain === null
          ? m.default_see_the_full_ai_readiness_picture_e09c825a()
          : m.default_check_all_of_domain_74c21488({ domain })
      }
      description={scanCtaDescription(tool, checkpointCount)}
      action={action}
    />
  );
};
