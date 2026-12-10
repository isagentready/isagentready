/**
 * The about page of webmcpaudit.com. A port of the first branch of `about_live.html.heex`.
 * Phoenix writes this copy in English only, outside Gettext, and so does this port.
 */
import { m } from "@isagentready/i18n";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { NavCard } from "@isagentready/ui/cards/nav-card";
import { StatCard } from "@isagentready/ui/cards/stat-card";
import { Button } from "@isagentready/ui/core/button";
import { Hero } from "@isagentready/ui/features/hero";
import { SectionHeading } from "@isagentready/ui/features/section-heading";
import type { ReactElement } from "react";
import type { PageContext } from "../shell/context.ts";
import { PageFooter } from "../shell/page-layout.tsx";
import { siteBaseUrl, sites } from "../shell/site.ts";
import { ScanEntryForm } from "../slots/scan-entry.tsx";
import type { Faq } from "./about-faqs.ts";
import { FaqList } from "./sections.tsx";

const protocols: ReadonlyArray<{
  readonly icon: string;
  readonly color: "gold" | "teal" | "coral";
  readonly title: string;
  readonly description: string;
}> = [
  {
    icon: "ph-code-bold",
    color: "gold",
    title: "WebMCP declarative API",
    description:
      "HTML form attributes that expose your site's actions as tool definitions for AI agents. The easiest way to make your website agent-interactive without building an API.",
  },
  {
    icon: "ph-identification-card-bold",
    color: "teal",
    title: "A2A agent card",
    description:
      "Google's Agent-to-Agent protocol. A JSON file at /.well-known/agent.json that describes your site's agent capabilities, skills, and supported interaction modes.",
  },
  {
    icon: "ph-plugs-connected-bold",
    color: "coral",
    title: "MCP discovery",
    description:
      "Model Context Protocol server discovery via /.well-known/mcp.json. Lets AI agents like Claude find and connect to your MCP endpoint for tool-use interactions.",
  },
  {
    icon: "ph-file-doc-bold",
    color: "teal",
    title: "OpenAPI spec",
    description:
      "An OpenAPI/Swagger specification that documents your API endpoints. AI agents use this to understand available operations, parameters, and response schemas.",
  },
  {
    icon: "ph-users-bold",
    color: "coral",
    title: "agents.json",
    description:
      "A directory file listing all agents and protocols your site supports. Helps AI systems discover which interaction methods are available in one lookup.",
  },
  {
    icon: "ph-text-columns-bold",
    color: "gold",
    title: "Form quality",
    description:
      "How well your HTML forms are structured for agent interaction: labels, field types, autocomplete attributes, and accessibility that lets agents fill forms correctly.",
  },
  {
    icon: "ph-cursor-click-bold",
    color: "gold",
    title: "Interactive surface coverage",
    description:
      "What percentage of your site's interactive elements (forms, buttons, actions) are exposed as agent-callable tools via WebMCP or similar protocols.",
  },
];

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
      <Hero
        size="lg"
        editorial
        title="What is WebMCP?"
        subtitle="WebMCP, A2A, and MCP are the protocols that let AI agents interact with your website, not just read it. We audit exactly how ready you are."
      >
        <ScanEntryForm
          locale={locale}
          origin={{ type: "about" }}
          size="lg"
          placeholder={m.default_enter_website_url_ef09c32b()}
          buttonText={m.web_audit_now_1f01c17e()}
          toolDescription="Audit a website URL for WebMCP and agent protocol readiness"
          className="mx-auto"
        />
      </Hero>

      <div className="bg-base-content/[0.03]">
        <section className="content-product px-4 sm:px-6 py-20">
          <SectionHeading
            size="md"
            editorial
            subtitle="Checks covering the agent protocol layer: the interfaces AI agents use to discover, understand, and interact with your website's functionality."
          >
            What we audit
          </SectionHeading>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {protocols.map((protocol) => (
              <AlertCard
                key={protocol.title}
                editorial
                surface="default"
                icon={protocol.icon}
                iconColor={protocol.color}
                title={protocol.title}
                description={protocol.description}
              />
            ))}
          </div>
        </section>
      </div>

      <section className="content-product px-4 sm:px-6 py-20">
        <SectionHeading
          size="sm"
          editorial
          subtitle="AI agents are evolving from reading websites to interacting with them. These protocols are the bridge."
        >
          Why agent protocols matter
        </SectionHeading>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <StatCard
            surface="default"
            label="EVIDENCE STATUS"
            value="EXP."
            icon="ph-chart-line-up-bold"
            variant="muted"
            secondaryText="WebMCP observations are experimental and do not affect the score"
          />
          <StatCard
            surface="default"
            label="PURPOSE PROFILES"
            value="3"
            animateTo={3}
            icon="ph-list-checks-bold"
            variant="muted"
            secondaryText="The primary interpretation layer for applicable stable signals"
          />
          <StatCard
            surface="default"
            label="METHODOLOGY"
            value="2027"
            animateTo={2027}
            animateFormat="plain"
            icon="ph-warning-bold"
            secondaryText="Weights and grade bands are explicit versioned policy choices"
          />
          <StatCard
            surface="default"
            label="SCORE EFFECT"
            value="0"
            animateTo={0}
            icon="ph-trophy-bold"
            secondaryText="Experimental WebMCP and browser outcomes add no headline points"
          />
        </div>
      </section>

      <div className="bg-base-content/[0.03]">
        <section className="content-reading px-4 sm:px-6 py-20 text-center">
          <SectionHeading
            size="sm"
            editorial
            subtitle="WebMCP Audit focuses on agent protocols. For the full AI readiness audit across 4 categories (access and discovery, readable content, interaction, and agent interfaces), visit IsAgentReady."
          >
            Want the complete picture?
          </SectionHeading>
          <Button
            href={siteBaseUrl(sites.isagentready)}
            variant="primary"
            size="lg"
            trailingIcon="ph-arrow-right"
          >
            Full AI Readiness Audit
          </Button>
        </section>
      </div>

      <section className="content-product px-4 sm:px-6 py-20">
        <SectionHeading
          size="sm"
          editorial
          subtitle="Common questions about WebMCP, agent protocols, and how we audit them."
        >
          Frequently asked questions
        </SectionHeading>
        <FaqList faqs={faqs} />
      </section>

      <section className="content-product px-4 sm:px-6 py-20">
        <SectionHeading
          size="sm"
          editorial
          subtitle="Measure protocol evidence and see which applicable checks need attention."
        >
          Explore more
        </SectionHeading>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <NavCard editorial label="TEST YOUR SITE" heading="Audit now" href={`/${locale}/`}>
            Enter your URL and get a detailed WebMCP audit in under a minute.
          </NavCard>
          <NavCard editorial label="SEE WHO LEADS" heading="Rankings" href={`/${locale}/rankings`}>
            See how websites rank on agent protocol readiness.
          </NavCard>
        </div>
      </section>

      <PageFooter context={context} />
    </>
  );
};
