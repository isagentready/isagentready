import { m } from "@isagentready/i18n";
import { Link } from "@isagentready/ui/link";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { PageIntro, productPageClass } from "../../../pages/page-intro.tsx";
import { toolCatalog } from "../../../pages/tools/copy.ts";
import { webMcpAuditRedirect } from "../../../pages/tools/route-data.ts";
import { shellSite } from "../../../shell/context.ts";
import { breadcrumbList, pageHead } from "../../../shell/head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";
import { localeUrl } from "../../../shell/site.ts";

const toolIconTones: Readonly<Record<string, string>> = {
  robots: "text-card-teal",
  llms: "text-brand-gold",
  "structured-data": "text-brand-coral",
};

/** The index of the free tools. */
const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  const { locale } = context;
  const { checkpointCount } = context.shell.methodology;
  return (
    <>
      <section aria-labelledby="tools-page-heading" className={productPageClass}>
        <PageIntro
          trail={[{ label: m.default_home_5f47dfe0(), href: `/${locale}/` }]}
          current={m.default_tools_80ca776a()}
          headingId="tools-page-heading"
          title={m.default_free_tools_e358ab92()}
          lead={m.default_quick_checks_for_one_part_of_3258e719({ count: checkpointCount })}
          level="index"
        />

        <div id="tools-list" className="grid grid-cols-1 gap-3 pt-4 sm:gap-5 md:grid-cols-3">
          {toolCatalog.map((tool) => (
            <Link
              key={tool.key}
              href={`/${locale}${tool.path}`}
              className="group flex flex-col gap-4 rounded-[20px] border border-border bg-base-200 p-7 transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-[0_18px_36px_-28px_rgba(22,24,31,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring motion-reduce:hover:translate-y-0"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-ink">
                <span
                  className={`${tool.icon} size-[22px] ${toolIconTones[tool.key] ?? "text-primary"}`}
                  aria-hidden="true"
                />
              </span>
              <span className="flex grow flex-col gap-2">
                <h2 className="font-display text-2xl leading-7 font-extrabold tracking-[-0.02em] text-base-content sm:text-[28px] sm:leading-8">
                  {tool.title()}
                </h2>
                <span className="text-[15px] leading-6 text-muted">{tool.description()}</span>
              </span>
              <span className="flex items-center justify-between gap-2 border-t border-border pt-4">
                <span className="font-mono text-xs leading-4 text-base-content">{tool.path}</span>
                <span
                  className="ph-arrow-right-bold size-4 shrink-0 text-primary transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:group-hover:translate-x-0"
                  aria-hidden="true"
                />
              </span>
            </Link>
          ))}
        </div>

        <section
          id="tools-index-scan-cta"
          className="flex flex-col justify-between gap-5 rounded-[20px] bg-ink p-6 max-sm:-mt-2 sm:px-10 sm:py-9 lg:flex-row lg:items-center lg:gap-12"
        >
          <div className="flex min-w-0 flex-col gap-3 lg:w-[680px]">
            <h2 className="font-display text-[28px] leading-8 font-extrabold tracking-[-0.02em] text-ink-content sm:text-[32px] sm:leading-9">
              {m.default_see_the_full_ai_readiness_picture_e09c825a()}
            </h2>
            <p className="text-[15px] leading-6 text-[#c3c7d0]">
              {m.web_measure_published_signals_and_get_recommendations_9ed10fc9()}
            </p>
          </div>
          <Link
            href={`/${locale}/`}
            className="inline-flex min-h-14 shrink-0 items-center justify-center gap-2 rounded-full bg-card-teal px-7 py-3 text-base leading-5 font-bold text-[#06231c] transition-[filter] duration-200 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring sm:self-start lg:self-auto"
          >
            {m.default_scan_a_website_1240d944()}
            <span className="ph-arrow-right-bold size-4 shrink-0" aria-hidden="true" />
          </Link>
        </section>
      </section>
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/tools/")({
  loader: ({ context }) => webMcpAuditRedirect(context, "/tools"),
  head: ({ match }) => {
    const { locale } = match.context;
    const site = shellSite(match.context.shell);
    const url = localeUrl(site, locale, "/tools");
    const title = m.default_free_ai_readiness_tools_9fd5b47e();
    return pageHead(match, {
      pageTitle: title,
      seo: {
        title,
        description: m.default_free_tools_to_test_how_ai_51f3f7ec(),
        url,
        jsonLd: [
          breadcrumbList([
            [m.default_home_5f47dfe0(), localeUrl(site, locale, "/")],
            [m.default_tools_80ca776a(), url],
          ]),
          {
            "@type": "ItemList",
            name: title,
            itemListElement: toolCatalog.map((tool, index) => ({
              "@type": "ListItem",
              position: index + 1,
              name: tool.title(),
              url: localeUrl(site, locale, tool.path),
            })),
          },
        ],
      },
    });
  },
  component: Page,
});
