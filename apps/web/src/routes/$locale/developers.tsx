import { CodeBlock } from "@isagentready/ui/atoms/code-block";
import { PageHeader } from "@isagentready/ui/core/header";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { InlineCode } from "@isagentready/ui/atoms/prose";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Card } from "@isagentready/ui/cards/card";
import { CommandBlock } from "@isagentready/ui/features/command-block";
import { DevToolsCard } from "@isagentready/ui/features/platform-install";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import { probeStepSnippet } from "@isagentready/ui/usage-events";
import { createFileRoute } from "@tanstack/react-router";
import { Fragment, type ReactElement } from "react";
import { developerPage } from "../../pages/page-copy.ts";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { mcpPlatforms, skillPlatforms } from "../../shell/dev-tools.ts";
import { pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl } from "../../shell/site.ts";

const text = "text-base-content/80 leading-relaxed";

const jumpPillClass = [
  "inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold",
  "bg-base-content/5 text-base-content/75 hover:bg-base-content/10 hover:text-base-content",
  "transition-colors duration-200",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
].join(" ");

const developerHubCopy = {
  en: {
    jumpLabel: "On this page",
    quickStart: "Quick start",
    cliApi: "CLI & API",
    sdk: "SDK",
    reference: "Reference",
    ci: "CI workflow",
    referenceHeading: "Reference and specifications",
    referenceSubtitle: "Protocols, checkpoint fields, discoverability probes and CI setup.",
  },
  nl: {
    jumpLabel: "Op deze pagina",
    quickStart: "Snelstart",
    cliApi: "CLI & API",
    sdk: "SDK",
    reference: "Referentie",
    ci: "CI-workflow",
    referenceHeading: "Referentie en specificaties",
    referenceSubtitle: "Protocollen, checkpoint-velden, probes en CI-koppeling.",
  },
} as const;

/** The developer hub view. */
export const DevelopersView = ({ context }: { readonly context: PageContext }): ReactElement => {
  const page = developerPage(shellSite(context.shell).key, context.locale);
  const { copy } = page;
  const hub = developerHubCopy[context.locale];
  return (
    <>
      <section
        aria-labelledby="developer-page-heading"
        className="content-product px-4 sm:px-6 pb-16 sm:pb-24"
      >
        <PageHeader id="developer-page-heading" lead={copy.subtitle}>
          {copy.heading}
        </PageHeader>

        <nav
          id="developer-jump-nav"
          aria-label={hub.jumpLabel}
          className="mt-8 flex flex-col gap-3 rounded-2xl border border-base-content/8 bg-base-200/70 p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
        >
          <div className="flex flex-wrap items-center gap-2">
            <a href="#developer-quick-start" className={jumpPillClass}>
              {hub.quickStart}
            </a>
            <a href="#developer-cli" className={jumpPillClass}>
              {hub.cliApi}
            </a>
            <a href="#developer-sdk" className={jumpPillClass}>
              {hub.sdk}
            </a>
            <a href="#developer-reference" className={jumpPillClass}>
              {hub.reference}
            </a>
            <a href="#developer-ci" className={jumpPillClass}>
              {hub.ci}
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-4 border-t border-base-content/8 pt-3 text-sm sm:border-t-0 sm:pt-0">
            <TextLink href="/openapi.json" variant="primary" size="sm" icon="ph-file-code-bold">
              OpenAPI
            </TextLink>
            <TextLink
              href="/api/v2/checkpoints"
              variant="primary"
              size="sm"
              icon="ph-list-checks-bold"
            >
              /api/v2/checkpoints
            </TextLink>
            <TextLink
              href="/.well-known/mcp/server-card.json"
              variant="primary"
              size="sm"
              icon="ph-plugs-bold"
            >
              MCP
            </TextLink>
          </div>
        </nav>

        <section
          id="developer-quick-start"
          data-developer-task="quick-start"
          className="mt-12 scroll-mt-28"
        >
          <DisplayHeading level="h2" size="sm" editorial>
            {copy.quick_start_heading}
          </DisplayHeading>
          <p className={`mt-3 max-w-2xl ${text}`}>{copy.quick_start_body}</p>
          <DevToolsCard
            variant="hero"
            editorial
            headingLevel="h3"
            mcpPlatforms={mcpPlatforms}
            skillPlatforms={skillPlatforms}
            scanLabel={copy.mcp_heading}
            fixLabel={copy.skills_heading}
            className="mt-6"
          />
        </section>

        <section id="developer-cli" data-developer-task="scan" className="mt-14 scroll-mt-28">
          <Card variant="default" size="md">
            <h2 className="text-editorial-heading text-xl">{copy.cli_heading}</h2>
            <p className={`mt-3 ${text}`}>{copy.cli_body}</p>
            <div className="mt-4 space-y-2">
              <CommandBlock command="npm install -g isagentready" snippet="cli-install" />
              <CommandBlock command="npx isagentready scan example.com" snippet="cli-scan" />
            </div>
            <p className={`mt-3 ${text}`}>
              <TextLink href="/openapi.json" variant="primary">
                OpenAPI
              </TextLink>
              {`: ${copy.api_body}`}
            </p>
          </Card>
        </section>

        <section id="developer-sdk" data-developer-task="sdk" className="mt-10 scroll-mt-28">
          <Card variant="default" size="md">
            <h2 className="text-editorial-heading text-xl">{copy.sdk_heading}</h2>
            <p className={`mt-3 ${text}`}>{copy.sdk_body}</p>
            <div className="mt-4">
              <CommandBlock command="npm install isagentready" snippet="sdk-install" />
            </div>
            <p className="mt-3">
              <TextLink
                href="https://npmx.dev/package/isagentready"
                variant="primary"
                trailingIcon="ph-arrow-up-right-bold"
              >
                {copy.sdk_registry}
              </TextLink>
            </p>
            <CodeBlock
              code={page.sdkExample}
              language="javascript"
              title="sdk.mjs"
              snippet="sdk-example"
              className="mt-4"
            />
          </Card>
        </section>

        <section id="developer-reference" className="mt-16 scroll-mt-28">
          <DisplayHeading level="h2" size="sm" editorial>
            {hub.referenceHeading}
          </DisplayHeading>
          <p className={`mt-2 max-w-2xl ${text}`}>{hub.referenceSubtitle}</p>
          <div className="mt-6 space-y-3">
            <section data-developer-task="protocols">
              <ResultDisclosure
                id="developer-protocols"
                icon="ph-plugs-bold"
                title={copy.protocol_heading}
              >
                <p className={text}>{copy.protocol_body}</p>
                <p className={`mt-3 ${text}`}>{copy.skills_body}</p>
              </ResultDisclosure>
            </section>

            <section
              id="developer-checkpoint-fields"
              data-developer-task="checkpoint-fields"
              className="scroll-mt-28"
            >
              <ResultDisclosure
                id="developer-checkpoint-fields-disclosure"
                icon="ph-list-checks-bold"
                title={copy.fields_heading}
              >
                <p className={text}>{copy.fields_body}</p>
                <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
                  {copy.fields.map(([field, description]) => (
                    <Fragment key={field}>
                      <dt>
                        <InlineCode>{field}</InlineCode>
                      </dt>
                      <dd className="text-base-content/80">{description}</dd>
                    </Fragment>
                  ))}
                </dl>
                <p className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                  <TextLink
                    href="/openapi.json"
                    variant="primary"
                    trailingIcon="ph-arrow-right-bold"
                  >
                    OpenAPI
                  </TextLink>
                  <TextLink
                    href="/api/v2/checkpoints"
                    variant="primary"
                    trailingIcon="ph-arrow-right-bold"
                  >
                    /api/v2/checkpoints
                  </TextLink>
                  <TextLink
                    href="/.well-known/mcp/server-card.json"
                    variant="primary"
                    trailingIcon="ph-arrow-right-bold"
                  >
                    MCP
                  </TextLink>
                </p>
              </ResultDisclosure>
            </section>

            <section
              id="discoverability-probes"
              data-developer-task="discoverability"
              className="scroll-mt-28"
            >
              <ResultDisclosure
                id="developer-probes"
                icon="ph-binoculars-bold"
                title={copy.probes_heading}
              >
                <p className={text}>{copy.probes_body}</p>
                <div className="mt-4 space-y-2">
                  {page.probeCommands.map((command, index) => (
                    <CommandBlock
                      key={command}
                      command={command}
                      snippet={probeStepSnippet(index)}
                    />
                  ))}
                </div>
                <p className={`mt-3 ${text}`}>{copy.probes_usage}</p>
                <p className={`mt-3 ${text}`}>{copy.probes_caveat}</p>
              </ResultDisclosure>
            </section>

            <section data-developer-task="reliability" className="space-y-3">
              <ResultDisclosure
                id="developer-errors"
                icon="ph-warning-circle-bold"
                title={copy.errors_heading}
              >
                <p className={text}>{copy.errors_body}</p>
                <p className={`mt-3 ${text}`}>{copy.problem_body}</p>
              </ResultDisclosure>
              <ResultDisclosure
                id="developer-compatibility"
                icon="ph-arrows-clockwise-bold"
                title={copy.compatibility_heading}
              >
                <p className={text}>{copy.compatibility_body}</p>
                <p className={`mt-3 ${text}`}>{copy.auth_body}</p>
                <p className={`mt-3 ${text}`}>{copy.a2a_body}</p>
              </ResultDisclosure>
            </section>

            <section id="developer-ci" data-developer-task="ci" className="scroll-mt-28">
              <ResultDisclosure
                id="developer-ci-disclosure"
                icon="ph-git-branch-bold"
                title={copy.ci_heading}
              >
                <p className={text}>{copy.ci_body}</p>
                <CodeBlock
                  code={page.ciWorkflow}
                  language="yaml"
                  title={copy.ci_title}
                  snippet="ci-workflow"
                  className="mt-4"
                />
                <p className={text}>{copy.ci_secrets}</p>
                <p className={`mt-3 ${text}`}>{copy.badge_body}</p>
              </ResultDisclosure>
            </section>
          </div>
        </section>
      </section>
      <PageFooter context={context} />
    </>
  );
};

const Developers = (): ReactElement => <DevelopersView context={Route.useRouteContext()} />;

export const Route = createFileRoute("/$locale/developers")({
  head: ({ match }) => {
    const site = shellSite(match.context.shell);
    const { locale } = match.context;
    const { copy } = developerPage(site.key, locale);
    return pageHead(match, {
      pageTitle: copy.heading,
      seo: {
        title: copy.heading,
        description:
          locale === "nl"
            ? "Documentatie voor de IsAgentReady API, MCP, A2A en skills."
            : "Documentation for the IsAgentReady API, MCP, A2A, and skills.",
        url: localeUrl(site, locale, "/developers"),
      },
    });
  },
  component: Developers,
});
