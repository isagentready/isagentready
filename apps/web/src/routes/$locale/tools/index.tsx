import { m } from "@isagentready/i18n";
import { NavCard } from "@isagentready/ui/cards/nav-card";
import { Button } from "@isagentready/ui/core/button";
import { CtaCard } from "@isagentready/ui/features/cta-card";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { toolCatalog } from "../../../pages/tools/copy.ts";
import { webMcpAuditRedirect } from "../../../pages/tools/route-data.ts";
import { shellSite } from "../../../shell/context.ts";
import { breadcrumbList, pageHead } from "../../../shell/head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";
import { localeUrl } from "../../../shell/site.ts";

/** The index of the free tools. */
const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  const { locale } = context;
  const { checkpointCount } = context.shell.methodology;
  return (
    <>
      <section
        aria-labelledby="tools-page-heading"
        className="content-product px-4 sm:px-6 py-16 sm:py-24"
      >
        <h1 id="tools-page-heading" className="text-editorial-heading text-4xl sm:text-5xl">
          {m.default_free_tools_e358ab92()}
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-base-content/80 leading-relaxed">
          {m.default_quick_checks_for_one_part_of_3258e719({
            count: checkpointCount,
          })}
        </p>
        <div id="tools-list" className="grid grid-cols-1 md:grid-cols-3 gap-5 mt-10">
          {toolCatalog.map((tool) => (
            <NavCard
              key={tool.key}
              editorial
              icon={tool.icon}
              label={tool.label()}
              heading={tool.title()}
              headingLevel="h2"
              headingSize="md"
              href={`/${locale}${tool.path}`}
            >
              {tool.description()}
            </NavCard>
          ))}
        </div>
        <CtaCard
          id="tools-index-scan-cta"
          editorial
          className="mt-12"
          badgeIcon="ph-scan-duotone"
          badgeText={m.default_full_scan_20f657ef()}
          title={m.default_see_the_full_ai_readiness_picture_e09c825a()}
          description={m.web_measure_published_signals_and_get_recommendations_9ed10fc9()}
          action={
            <Button href={`/${locale}/`} variant="primary" size="lg" icon="ph-scan-bold">
              {m.default_scan_a_website_1240d944()}
            </Button>
          }
        />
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
