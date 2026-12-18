/**
 * The about page of webmcpaudit.com. A port of the first branch of `about_live.html.heex`.
 * Phoenix writes this copy in English only, outside Gettext, and so does this port.
 */
import { m } from "@isagentready/i18n";
import { ArrowText } from "@isagentready/ui/features/blog-arrow";
import type { ReactElement } from "react";
import type { PageContext } from "../shell/context.ts";
import { PageFooter } from "../shell/page-layout.tsx";
import { siteBaseUrl, sites } from "../shell/site.ts";
import type { Faq } from "./about-faqs.ts";
import { MetricCard } from "./about-sections.tsx";
import { ScanField } from "./scan-field.tsx";
import {
  ExploreSection,
  FaqSection,
  focusRing,
  pageColumn,
  panel,
  RowHeading,
  ruledSection,
  sectionGap,
  sectionText,
} from "./sections.tsx";

const protocols: ReadonlyArray<{
  readonly title: string;
  readonly description: string;
}> = [
  {
    title: "WebMCP declarative API (experimental)",
    description:
      "HTML form attributes that expose your site's actions as tool definitions for AI agents. The easiest way to make your website agent-interactive without building an API.",
  },
  {
    title: "A2A agent card",
    description:
      "Google's Agent-to-Agent protocol. A JSON file at /.well-known/agent.json that describes your site's agent capabilities, skills, and supported interaction modes.",
  },
  {
    title: "MCP discovery",
    description:
      "Model Context Protocol server discovery via /.well-known/mcp.json. Lets AI agents like Claude find and connect to your MCP endpoint for tool-use interactions.",
  },
  {
    title: "OpenAPI spec",
    description:
      "An OpenAPI/Swagger specification that documents your API endpoints. AI agents use this to understand available operations, parameters, and response schemas.",
  },
  {
    title: "agents.json",
    description:
      "A directory file listing all agents and protocols your site supports. Helps AI systems discover which interaction methods are available in one lookup.",
  },
  {
    title: "Form quality",
    description:
      "How well your HTML forms are structured for agent interaction: labels, field types, autocomplete attributes, and accessibility that lets agents fill forms correctly.",
  },
  {
    title: "Interactive surface coverage",
    description:
      "What percentage of your site's interactive elements (forms, buttons, actions) are exposed as agent-callable tools via WebMCP or similar protocols.",
  },
];

const metrics: ReadonlyArray<{
  readonly label: string;
  readonly value: string;
  readonly text: string;
}> = [
  {
    label: "Evidence status",
    value: "EXP.",
    text: "WebMCP observations are experimental and do not affect the score",
  },
  {
    label: "Purpose profiles",
    value: "3",
    text: "The primary interpretation layer for applicable stable signals",
  },
  {
    label: "Methodology",
    value: "2027",
    text: "Weights and grade bands are explicit versioned policy choices",
  },
  {
    label: "Score effect",
    value: "0",
    text: "Experimental WebMCP and browser outcomes add no headline points",
  },
];

const AuditHeader = ({ locale }: { readonly locale: string }): ReactElement => (
  <header
    data-page-header=""
    className="flex flex-col items-center gap-6 pt-10 text-center sm:pt-[88px]"
  >
    <h1 className="max-w-[860px] font-display text-[44px] leading-[46px] font-extrabold tracking-[-0.035em] text-balance sm:text-[64px] sm:leading-[64px] lg:text-[80px] lg:leading-[80px]">
      What is WebMCP?
    </h1>
    <p className="max-w-[680px] text-base leading-[26px] text-muted sm:text-[19px] sm:leading-[30px]">
      WebMCP, A2A, and MCP are the protocols that let AI agents interact with your website, not just
      read it. We audit exactly how ready you are.
    </p>
    <ScanField
      size="lg"
      locale={locale}
      origin={{ type: "about" }}
      placeholder={m.default_enter_website_url_ef09c32b()}
      buttonText={m.web_audit_now_1f01c17e()}
      toolDescription="Audit a website URL for WebMCP and agent protocol readiness"
      className="sm:w-[640px]"
    />
  </header>
);

/** The audited protocols, and a dark card with the link to the full audit. */
const ProtocolSection = (): ReactElement => (
  <section className={`${sectionGap} ${ruledSection} flex flex-col gap-8`}>
    <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-16">
      <h2 className="font-display text-[34px] leading-[38px] font-extrabold tracking-[-0.03em] sm:text-5xl sm:leading-[52px]">
        What we audit
      </h2>
      <p className={`lg:w-[520px] lg:shrink-0 ${sectionText}`}>
        Checks covering the agent protocol layer: the interfaces AI agents use to discover,
        understand, and interact with your website&apos;s functionality.
      </p>
    </div>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5">
      {protocols.map((protocol) => (
        <div key={protocol.title} className={`flex flex-col gap-3 p-6 ${panel}`}>
          <h3 className="font-display text-xl leading-[26px] font-bold">{protocol.title}</h3>
          <p className="text-sm leading-[22px] text-muted">{protocol.description}</p>
        </div>
      ))}
      <div
        data-theme="dark"
        className="flex flex-col justify-between gap-3 rounded-[20px] bg-ink p-6 text-base-content"
      >
        <h3 className="font-display text-[22px] leading-7 font-bold text-ink-content">
          Want the complete picture?
        </h3>
        <p className="text-sm leading-[22px] text-muted">
          WebMCP Audit focuses on agent protocols. For the full AI readiness audit across 4
          categories (access and discovery, readable content, interaction, and agent interfaces),
          visit IsAgentReady.
        </p>
        <a
          href={siteBaseUrl(sites.isagentready)}
          className={`w-fit rounded-sm text-[15px] leading-5 font-semibold text-primary underline-offset-4 hover:underline pointer-coarse:py-3 ${focusRing}`}
        >
          <ArrowText label="Full AI Readiness Audit" direction="up-right" />
        </a>
      </div>
    </div>
  </section>
);

export const WebMcpAbout = ({
  context,
  faqs,
}: {
  readonly context: PageContext;
  readonly faqs: ReadonlyArray<Faq>;
}): ReactElement => {
  const { locale } = context;
  return (
    <>
      <div className={`${pageColumn} pb-10`}>
        <AuditHeader locale={locale} />
        <ProtocolSection />
        <section className={`${sectionGap} ${ruledSection}`}>
          <RowHeading
            title="Why agent protocols matter"
            subtitle="AI agents are evolving from reading websites to interacting with them. These protocols are the bridge."
          />
          <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:gap-5">
            {metrics.map((metric) => (
              <MetricCard key={metric.label} size="md" {...metric} />
            ))}
          </div>
        </section>
        <FaqSection
          title="Frequently asked questions"
          subtitle="Common questions about WebMCP, agent protocols, and how we audit them."
          faqs={faqs}
          openIndex={0}
        />
        <ExploreSection
          subtitle="Measure protocol evidence and see which applicable checks need attention."
          links={[
            { heading: m.web_audit_now_1f01c17e(), href: `/${locale}/` },
            { heading: m.default_rankings_5b47265c(), href: `/${locale}/rankings` },
          ]}
        />
      </div>
      <PageFooter context={context} />
    </>
  );
};
