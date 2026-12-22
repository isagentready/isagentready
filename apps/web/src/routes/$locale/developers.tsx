import { m } from "@isagentready/i18n";
import { TabPanel, Tabs } from "@isagentready/ui/atoms/tabs";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import type { Platform } from "@isagentready/ui/features/platform-install";
import {
  installTabSelectedEvent,
  installTool,
  probeStepSnippet,
  type InstallRow,
  type InstallTabSelectedDetail,
} from "@isagentready/ui/usage-events";
import { createFileRoute } from "@tanstack/react-router";
import { useState, type ReactElement, type ReactNode } from "react";
import { useFragmentDetails } from "../../pages/fragment-details.ts";
import { InkCode, InkCommand } from "../../pages/ink-code.tsx";
import { MetaBar } from "../../pages/meta-bar.tsx";
import { developerPage, pageScanDocs } from "../../pages/page-copy.ts";
import { PageIntro, productPageClass, SectionIntro } from "../../pages/page-intro.tsx";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { mcpPlatforms, skillPlatforms } from "../../shell/dev-tools.ts";
import { pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl } from "../../shell/site.ts";

type DeveloperPage = ReturnType<typeof developerPage>;

type PageScanDocs = ReturnType<typeof pageScanDocs>;

const textClass = "text-sm leading-[22px] text-muted";

const cardClass = "rounded-[20px] border border-border bg-base-200";

const cardHeadingClass =
  "font-display text-2xl leading-7 font-extrabold tracking-[-0.02em] text-base-content";

const jumpLinks = [
  ["#developer-quick-start", m.web_quick_start_d1c1f2fa],
  ["#developer-cli", m.web_cli_and_api_72ef7a76],
  ["#developer-sdk", () => "SDK"],
  ["#developer-reference", m.web_reference_79ba7698],
  ["#developer-ci", m.web_ci_workflow_29306694],
] as const;

const endpointLinks = [
  { href: "/openapi.json", label: "OpenAPI" },
  { href: "/api/v2/checkpoints", label: "/api/v2/checkpoints" },
  { href: "/.well-known/mcp/server-card.json", label: "MCP" },
];

const platformTones = {
  dark: {
    theme: "dark",
    card: "bg-ink!",
    tabs: "bg-base-200 [&_[role=tab]]:text-[#c3c7d0]! [&_[role=tab][aria-selected=true]]:bg-primary! [&_[role=tab][aria-selected=true]]:text-primary-content!",
    command: "inset",
  },
  light: {
    theme: undefined,
    card: "border border-border bg-base-200",
    tabs: "bg-base-300 [&_[role=tab]]:text-muted! [&_[role=tab][aria-selected=true]]:bg-white! [&_[role=tab][aria-selected=true]]:text-base-content! dark:[&_[role=tab][aria-selected=true]]:bg-base-100!",
    command: "light",
  },
} as const;

const tabsClass =
  "m-0! gap-1! [&_[role=tab]]:px-3.5! [&_[role=tab]]:py-[7px]! [&_[role=tab]]:text-[13px]! [&_[role=tab]]:leading-4! [&_[role=tab]]:font-medium! [&_[role=tab][aria-selected=true]]:font-bold! [&_[role=tab]]:pointer-coarse:min-h-11";

const reportTabSelected = (platform: string, row: InstallRow): void => {
  const tool = installTool(platform);
  if (tool !== undefined) {
    const detail: InstallTabSelectedDetail = { tool, row };
    document.dispatchEvent(new CustomEvent(installTabSelectedEvent, { bubbles: true, detail }));
  }
};

const PlatformCard = ({
  id,
  heading,
  platforms,
  row,
  tone,
  ariaLabel,
  hint,
}: {
  readonly id: string;
  readonly heading: string;
  readonly platforms: ReadonlyArray<Platform>;
  readonly row: InstallRow;
  readonly tone: keyof typeof platformTones;
  readonly ariaLabel: string;
  readonly hint: string;
}): ReactElement => {
  const style = platformTones[tone];
  const [active, setActive] = useState(platforms[0]?.id ?? "");
  const selectPlatform = (next: string): void => {
    if (next !== active) {
      setActive(next);
      reportTabSelected(next, row);
    }
  };
  return (
    <div
      id={id}
      data-install-row={row}
      data-theme={style.theme}
      className={`flex min-w-0 flex-col gap-4 rounded-[20px] p-5 text-base-content sm:p-7 ${style.card}`}
    >
      <h3 className="text-lg leading-6 font-bold">{heading}</h3>
      <div className={`w-fit max-w-full rounded-full ${style.tabs}`}>
        <Tabs
          id={`${id}-tabs`}
          mode="tabs"
          variant="pill"
          ariaLabel={ariaLabel}
          active={active}
          onChange={selectPlatform}
          tabs={platforms.map((platform) => ({ id: platform.id, label: platform.label }))}
          className={tabsClass}
        />
      </div>
      {platforms.map((platform) => (
        <TabPanel
          key={platform.id}
          tabsId={`${id}-tabs`}
          tab={platform.id}
          active={platform.id === active}
        >
          <InkCommand
            command={platform.command}
            snippet={installTool(platform.id)}
            tone={style.command}
          />
        </TabPanel>
      ))}
      <p className="text-[13px] leading-5 text-muted">{hint}</p>
    </div>
  );
};

const QuickStart = ({ copy }: { readonly copy: DeveloperPage["copy"] }): ReactElement => (
  <section
    id="developer-quick-start"
    data-developer-task="quick-start"
    className="flex scroll-mt-28 flex-col gap-5 max-sm:pt-4 sm:pt-8"
  >
    <SectionIntro
      headingId="developer-quick-start-heading"
      title={copy.quick_start_heading}
      lead={copy.quick_start_body}
      leadWidth="narrow"
    />
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <PlatformCard
        id="mcp-platforms-hero"
        heading={copy.mcp_heading}
        platforms={mcpPlatforms}
        row="scan"
        tone="dark"
        ariaLabel={m.default_choose_your_editor_9a77dc2a()}
        hint={m.default_install_our_mcp_server_to_scan_25e26adf()}
      />
      <PlatformCard
        id="skill-platforms-devtools"
        heading={copy.skills_heading}
        platforms={skillPlatforms}
        row="fix"
        tone="light"
        ariaLabel={m.default_choose_your_ai_coding_agent_a39de04c()}
        hint={copy.skills_body}
      />
    </div>
  </section>
);

const Libraries = ({ page }: { readonly page: DeveloperPage }): ReactElement => {
  const { copy } = page;
  return (
    <div className="flex flex-col gap-5 lg:flex-row">
      <section
        id="developer-cli"
        data-developer-task="scan"
        className={`flex min-w-0 lg:flex-[1_1_0] scroll-mt-28 flex-col gap-3.5 p-5 sm:p-7 ${cardClass}`}
      >
        <h2 className={cardHeadingClass}>{copy.cli_heading}</h2>
        <p className={textClass}>{copy.cli_body}</p>
        <InkCommand command="npm install -g isagentready" snippet="cli-install" />
        <InkCommand command="npx isagentready scan example.com" snippet="cli-scan" />
        <p className="text-sm leading-[22px] text-base-content">{copy.api_body}</p>
      </section>

      <section
        id="developer-sdk"
        data-developer-task="sdk"
        className={`flex min-w-0 lg:flex-[1.2_1_0] scroll-mt-28 flex-col gap-3.5 p-5 sm:p-7 ${cardClass}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-2">
          <h2 className={cardHeadingClass}>{copy.sdk_heading}</h2>
          <TextLink
            href="https://npmx.dev/package/isagentready"
            variant="primary"
            trailingIcon="ph-arrow-up-right-bold"
            className="gap-0.5! text-[13px] leading-[18px] font-bold [&>span:last-child]:size-3"
          >
            {copy.sdk_registry}
          </TextLink>
        </div>
        <p className={textClass}>{copy.sdk_body}</p>
        <InkCommand command="npm install isagentready" snippet="sdk-install" />
        <InkCode
          code={page.sdkExample}
          language="javascript"
          title="sdk.mjs"
          snippet="sdk-example"
        />
      </section>
    </div>
  );
};

const Disclosure = ({
  id,
  task,
  title,
  open = false,
  children,
}: {
  readonly id: string;
  readonly task: string;
  readonly title: string;
  readonly open?: boolean | undefined;
  readonly children: ReactNode;
}): ReactElement => (
  <details
    id={id}
    open={open}
    data-developer-task={task}
    className="result-disclosure scroll-mt-28"
  >
    <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-[18px] text-base leading-[22px] font-bold text-base-content focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">
      <span className="min-w-0">{title}</span>
      <span
        className="result-disclosure-caret ph-caret-down-bold size-4 shrink-0 transition-transform duration-200"
        aria-hidden="true"
      />
    </summary>
    <div className={`-mt-1.5 flex flex-col gap-3 pb-[18px] ${textClass}`}>{children}</div>
  </details>
);

const PageScans = ({ docs }: { readonly docs: NonNullable<PageScanDocs> }): ReactElement => (
  <Disclosure id="developer-page-scans" task="page-scans" title={docs.heading}>
    <p>{docs.body}</p>
    <InkCommand command={docs.startCommand} />
    <p>{docs.poll}</p>
    <p>{docs.latest}</p>
    <InkCommand command={docs.latestCommand} />
    <p>{docs.mcp}</p>
    <p>{docs.privacy}</p>
  </Disclosure>
);

const ReferenceList = ({
  page,
  pageScans,
}: {
  readonly page: DeveloperPage;
  readonly pageScans: PageScanDocs;
}): ReactElement => {
  const { copy } = page;
  return (
    <div className={`min-w-0 flex-1 divide-y divide-border px-5 py-2 sm:px-6 ${cardClass}`}>
      <Disclosure
        id="developer-checkpoint-fields"
        task="checkpoint-fields"
        title={copy.fields_heading}
        open
      >
        <p>{copy.fields_body}</p>
        <dl className="flex flex-col gap-1.5">
          {copy.fields.map(([field, description]) => (
            <div key={field} className="flex flex-col gap-x-4 sm:flex-row">
              <dt className="font-mono text-[13px] leading-5 text-base-content sm:w-[130px] sm:shrink-0">
                {field}
              </dt>
              <dd className="leading-5">{description}</dd>
            </div>
          ))}
        </dl>
      </Disclosure>
      {pageScans === null ? null : <PageScans docs={pageScans} />}
      <Disclosure id="developer-protocols" task="protocols" title={copy.protocol_heading}>
        <p>{copy.protocol_body}</p>
      </Disclosure>
      <Disclosure id="developer-webhooks" task="webhooks" title={copy.webhooks_heading}>
        <p>{copy.webhooks_body}</p>
        <p>{copy.webhooks_signature}</p>
      </Disclosure>
      <Disclosure id="developer-errors" task="reliability" title={copy.errors_heading}>
        <p>{copy.errors_body}</p>
        <p>{copy.problem_body}</p>
      </Disclosure>
      <Disclosure id="discoverability-probes" task="discoverability" title={copy.probes_heading}>
        <p>{copy.probes_body}</p>
        {page.probeCommands.map((command, index) => (
          <InkCommand key={command} command={command} snippet={probeStepSnippet(index)} />
        ))}
        <p>{copy.probes_usage}</p>
        <p>{copy.probes_caveat}</p>
      </Disclosure>
      <Disclosure
        id="developer-compatibility"
        task="reliability"
        title={copy.compatibility_heading}
      >
        <p>{copy.compatibility_body}</p>
        <p>{copy.a2a_body}</p>
      </Disclosure>
    </div>
  );
};

const CiCard = ({ page }: { readonly page: DeveloperPage }): ReactElement => {
  const { copy } = page;
  return (
    <section
      id="developer-ci"
      data-developer-task="ci"
      data-theme="dark"
      className="flex w-full min-w-0 shrink-0 scroll-mt-28 flex-col gap-3.5 rounded-[20px] bg-ink! p-5 text-[13px] leading-5 text-muted sm:p-7 lg:w-[460px]"
    >
      <h3 className={cardHeadingClass}>{copy.ci_heading}</h3>
      <p className="text-sm leading-[22px] text-[#c3c7d0]">{copy.ci_body}</p>
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 break-words">
        {copy.ci_steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <InkCode
        code={page.ciWorkflow}
        language="yaml"
        snippet="ci-workflow"
        size="sm"
        surface="inset"
        wrap
      />
      <p className="text-xs leading-[17px] uppercase">
        {m.web_long_lines_wrap_on_screen_only_b14c4cd7()}
      </p>
      <p>{copy.auth_body}</p>
      <p>{copy.ci_secrets}</p>
      <p>{copy.badge_body}</p>
    </section>
  );
};

/** The developer hub view. */
export const DevelopersView = ({ context }: { readonly context: PageContext }): ReactElement => {
  useFragmentDetails();
  const { locale } = context;
  const site = shellSite(context.shell).key;
  const page = developerPage(site, locale);
  const { copy } = page;
  return (
    <>
      <div className={productPageClass}>
        <PageIntro
          trail={[{ label: m.default_home_5f47dfe0(), href: `/${locale}/` }]}
          current={copy.heading}
          headingId="developer-page-heading"
          title={copy.heading}
          lead={copy.subtitle}
          level="index"
        />
        <MetaBar
          pill={m.web_on_this_page_19c98a95()}
          linksLabel={copy.protocol_heading}
          links={endpointLinks}
        >
          <nav
            id="developer-jump-nav"
            aria-label={m.web_on_this_page_19c98a95()}
            className="flex flex-wrap items-center gap-x-6 gap-y-2"
          >
            {jumpLinks.map(([href, label]) => (
              <a
                key={href}
                href={href}
                className="rounded text-sm leading-5 font-semibold text-base-content transition-colors duration-150 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:py-3"
              >
                {label()}
              </a>
            ))}
          </nav>
        </MetaBar>
        <QuickStart copy={copy} />
        <Libraries page={page} />
        <section
          id="developer-reference"
          className="flex scroll-mt-28 flex-col gap-4 max-sm:pt-4 sm:pt-10"
        >
          <SectionIntro
            headingId="developer-reference-heading"
            title={m.web_reference_and_specifications_a86b76ad()}
            lead={m.web_protocols_checkpoint_fields_discoverability_probes_and_f78d8849()}
            leadWidth="fit"
          />
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
            <ReferenceList page={page} pageScans={pageScanDocs(site, locale)} />
            <CiCard page={page} />
          </div>
        </section>
      </div>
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
        description: m.web_documentation_for_the_isagentready_api_mcp_dfae60ec(),
        url: localeUrl(site, locale, "/developers"),
      },
    });
  },
  component: Developers,
});
