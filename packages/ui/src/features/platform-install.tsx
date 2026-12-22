import { m } from "@isagentready/i18n";
import { useEffect, useRef, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import { CommandText } from "../atoms/command-text.tsx";
import { CopyButton } from "../atoms/copy-button.tsx";
import { TabPanel, Tabs } from "../atoms/tabs.tsx";
import { Card } from "../cards/card.tsx";
import { platformTabs } from "../hooks/platform-tabs.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import { installTool, type InstallRow } from "../lib/usage-events.ts";
import { scrollableCommand } from "./command-block.tsx";
import { CtaCard } from "./cta-card.tsx";

export type Platform = { readonly id: string; readonly label: string; readonly command: string };

/**
 * A container with the PlatformTabs behaviour: the choice persists under `storageKey`. The `row`
 * names the install row in the usage events of the tabs and the copy buttons.
 */
const PlatformGroup = ({
  id,
  storageKey,
  row,
  className,
  children,
}: {
  readonly id: string;
  readonly storageKey?: string;
  readonly row: InstallRow;
  readonly className?: string;
  readonly children: ReactNode;
}): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => mountOn(ref, platformTabs), []);
  return (
    <div
      ref={ref}
      id={id}
      data-storage-key={storageKey}
      data-install-row={row}
      className={className}
    >
      {children}
    </div>
  );
};

/** The platform choice. The PlatformTabs behaviour handles the clicks, so the bar has no `onChange`. */
const PlatformChoice = ({
  id,
  ariaLabel,
  platforms,
  size = "md",
  variant = "chip",
  className,
}: {
  readonly id: string;
  readonly ariaLabel: string;
  readonly platforms: ReadonlyArray<Platform>;
  readonly size?: "sm" | "md";
  readonly variant?: "chip" | "underline" | undefined;
  readonly className?: string;
}): ReactElement => (
  <Tabs
    id={id}
    mode="tabs"
    variant={variant}
    size={size}
    ariaLabel={ariaLabel}
    active={platforms[0]?.id ?? null}
    tabs={platforms.map((platform) => ({ id: platform.id, label: platform.label }))}
    className={className}
  />
);

const CommandPanels = ({
  tabsId,
  platforms,
  small,
}: {
  readonly tabsId: string;
  readonly platforms: ReadonlyArray<Platform>;
  readonly small: boolean;
}): ReactElement => (
  <>
    {platforms.map((platform, index) => (
      <TabPanel
        key={platform.id}
        tabsId={tabsId}
        tab={platform.id}
        active={index === 0}
        data-command-display=""
        data-platform={platform.id}
        data-command={platform.command}
        className={
          small ? "flex items-center gap-2 px-3 py-2" : "flex items-center gap-3 px-4 py-3"
        }
      >
        <span
          className={cx("text-primary/60", small ? "text-xs" : "text-sm", "select-none shrink-0")}
        >
          $
        </span>
        <code
          tabIndex={0}
          className={cx(
            "font-mono",
            small ? "text-xs text-base-content/80" : "text-sm",
            scrollableCommand,
          )}
        >
          {platform.command}
        </code>
        <CopyButton text={platform.command} snippet={installTool(platform.id)} size="sm" />
      </TabPanel>
    ))}
  </>
);

/** The command box of the hero layout. A long command wraps. */
const HeroCommandPanels = ({
  tabsId,
  platforms,
}: {
  readonly tabsId: string;
  readonly platforms: ReadonlyArray<Platform>;
}): ReactElement => (
  <div>
    {platforms.map((platform, index) => (
      <TabPanel
        key={platform.id}
        tabsId={tabsId}
        tab={platform.id}
        active={index === 0}
        data-command-display=""
        data-platform={platform.id}
        data-command={platform.command}
        className="flex items-center gap-3 rounded-[12px] border border-border bg-base-200 py-2 pl-[18px] pr-2"
      >
        <code className="min-w-0 flex-1 font-mono text-[13px] leading-5 text-base-content">
          <CommandText command={platform.command} />
        </code>
        <CopyButton text={platform.command} snippet={installTool(platform.id)} withText />
      </TabPanel>
    ))}
  </div>
);

const externalLink =
  "inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary transition-colors duration-150 hover:text-primary/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const skillsRepository = "https://github.com/isagentready/isagentready-skills";

export type SkillInstallCardProps = Omit<
  HTMLAttributes<HTMLElement>,
  "className" | "children" | "title"
> & {
  readonly variant?: "hero" | "inline" | undefined;
  readonly platforms: ReadonlyArray<Platform>;
  /** The failing categories of the hero variant as `[category, label]` pairs. */
  readonly failingCategories?: ReadonlyArray<readonly [string, string]> | undefined;
  /** The category of the inline variant. */
  readonly category?: string | null | undefined;
  readonly className?: string | undefined;
};

/** The install commands of the AI agent skills, as a hero card or inline in a category. */
export const SkillInstallCard = ({
  variant = "hero",
  platforms,
  failingCategories = [],
  category = null,
  className,
  ...rest
}: SkillInstallCardProps): ReactElement => {
  const first = platforms[0];
  if (variant === "inline") {
    return (
      <PlatformGroup
        id={`skill-inline-${category ?? ""}`}
        row="fix"
        className={cx(
          "border-t border-base-content/5 px-4 py-3",
          "flex flex-col items-start gap-2",
          className,
        )}
      >
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-base-content/80 shrink-0">
          {m.web_fix_with_ai_skills_d02d9d2a()}
        </span>
        <div className="w-full min-w-0">
          <div className="flex items-center gap-2 rounded-xl border border-border bg-base-200 px-3 py-1.5">
            {platforms.map((platform) => (
              <span
                key={platform.id}
                data-command-display=""
                data-platform={platform.id}
                data-command={platform.command}
                tabIndex={0}
                className={cx(
                  "font-mono text-xs text-muted",
                  scrollableCommand,
                  platform.id !== first?.id && "hidden",
                )}
              >
                <span className="text-primary/60 select-none">$ </span>
                {platform.command}
              </span>
            ))}
            <CopyButton
              text={first?.command ?? ""}
              snippet={installTool(first?.id)}
              size="sm"
              data-copy-platform=""
            />
          </div>
        </div>
      </PlatformGroup>
    );
  }
  return (
    <CtaCard
      badgeIcon="ph-lightning-bold"
      badgeText={m.web_ai_skills_fa810c5d()}
      title={m.default_fix_with_ai_agent_skills_ae8335c9()}
      description={m.default_install_our_open_source_skills_to_337eda36()}
      className={className}
      {...rest}
      features={
        failingCategories.length > 0 ? (
          <ul className="space-y-2.5">
            {failingCategories.map(([failing, label]) => (
              <li key={failing} className="flex items-center gap-3 text-sm">
                <span>{label}</span>
              </li>
            ))}
          </ul>
        ) : null
      }
      action={
        <PlatformGroup id="skill-platforms-hero" row="fix" className="space-y-3">
          <PlatformChoice
            id="skill-platforms-hero-tabs"
            ariaLabel={m.default_choose_your_ai_coding_agent_a39de04c()}
            platforms={platforms}
          />
          <div className="rounded-xl bg-base-content/[0.04] overflow-hidden">
            <CommandPanels tabsId="skill-platforms-hero-tabs" platforms={platforms} small={false} />
          </div>
          <a
            href={skillsRepository}
            target="_blank"
            rel="noopener noreferrer"
            className={externalLink}
          >
            <span className="ph-github-logo-bold size-4" />
            <span>{m.default_view_on_github_082d5cd6()}</span>
            <span className="ph-arrow-up-right-bold size-3" />
          </a>
        </PlatformGroup>
      }
    />
  );
};

export type DevToolsCardProps = Omit<
  HTMLAttributes<HTMLElement>,
  "className" | "children" | "title"
> & {
  readonly variant?: "hero" | "compact" | undefined;
  readonly mcpPlatforms: ReadonlyArray<Platform>;
  readonly skillPlatforms: ReadonlyArray<Platform>;
  readonly scanLabel?: string | undefined;
  readonly fixLabel?: string | undefined;
  readonly headingLevel?: "h2" | "h3" | undefined;
  /** The link of the developer documentation in the hero layout. */
  readonly docsHref?: string | undefined;
  readonly editorial?: boolean | undefined;
  readonly className?: string | undefined;
};

const CompactGroup = ({
  id,
  storageKey,
  row,
  label,
  ariaLabel,
  platforms,
}: {
  readonly id: string;
  readonly storageKey: string;
  readonly row: InstallRow;
  readonly label: string;
  readonly ariaLabel: string;
  readonly platforms: ReadonlyArray<Platform>;
}): ReactElement => (
  <PlatformGroup id={id} storageKey={storageKey} row={row}>
    <span className="mb-2 block text-sm font-semibold text-base-content">{label}</span>
    <PlatformChoice
      id={`${id}-tabs`}
      ariaLabel={ariaLabel}
      platforms={platforms}
      size="sm"
      className="mb-2"
    />
    <div className="rounded-xl border border-border bg-base-200 overflow-hidden">
      <CommandPanels tabsId={`${id}-tabs`} platforms={platforms} small />
    </div>
  </PlatformGroup>
);

type ToolRow = {
  readonly name: string;
  readonly tone: string;
  readonly description: () => string;
};

const toolRows: ReadonlyArray<ToolRow> = [
  {
    name: "scan_website",
    tone: "text-primary",
    description: m.web_scans_example_com_and_returns_the_f3266353,
  },
  {
    name: "get_scan_results",
    tone: "text-primary",
    description: m.web_with_only_failing_returns_the_failing_c6dc8b85,
  },
  {
    name: "get_checkpoint",
    tone: "text-primary",
    description: m.web_reads_why_a_checkpoint_matters_and_94cf7253,
  },
  {
    name: "fix-checkpoints",
    tone: "text-[#9a510e] dark:text-accent",
    description: m.web_the_skill_applies_the_fixes_in_008c5557,
  },
];

const onlyFailing = "only_failing";

/** The description of a tool. The name of a parameter has the code font. */
const ToolDescription = ({ text }: { readonly text: string }): ReactElement => {
  const [before = "", after] = text.split(onlyFailing);
  return (
    <p className="min-w-0 flex-1 text-sm leading-5 text-base-content">
      {before}
      {after !== undefined && <code className="font-mono text-[13px]">{onlyFailing}</code>}
      {after}
    </p>
  );
};

const headerActionClass =
  "inline-flex items-center justify-center rounded-full border px-[18px] py-[11px] text-sm font-semibold leading-[18px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11";

const HeroSection = ({
  id,
  title,
  description,
  storageKey,
  row,
  ariaLabel,
  platforms,
}: {
  readonly id: string;
  readonly title: ReactNode;
  readonly description: string;
  readonly storageKey: string;
  readonly row: InstallRow;
  readonly ariaLabel: string;
  readonly platforms: ReadonlyArray<Platform>;
}): ReactElement => (
  <section className="flex flex-col gap-3.5">
    <h3 className="font-display text-[19px] font-extrabold leading-6 tracking-[-0.02em] text-base-content sm:text-[26px] sm:leading-[1.1]">
      {title}
    </h3>
    <p className="max-w-[480px] text-base leading-[1.55] text-muted">{description}</p>
    <PlatformGroup id={id} storageKey={storageKey} row={row} className="flex flex-col gap-3.5">
      <PlatformChoice
        id={`${id}-tabs`}
        ariaLabel={ariaLabel}
        platforms={platforms}
        variant="underline"
        className="mt-1.5"
      />
      <HeroCommandPanels tabsId={`${id}-tabs`} platforms={platforms} />
    </PlatformGroup>
  </section>
);

type DevToolsLayoutProps = Omit<DevToolsCardProps, "variant">;

const CompactDevTools = ({
  mcpPlatforms,
  skillPlatforms,
  scanLabel,
  fixLabel,
  headingLevel: _headingLevel,
  docsHref: _docsHref,
  editorial = false,
  className,
  ...rest
}: DevToolsLayoutProps): ReactElement => (
  <Card size="lg" surface={editorial ? "default" : null} className={className} {...rest}>
    <div className="flex items-center gap-3 mb-3">
      <span className="ph-terminal-window-bold size-5 opacity-60" />
      <span className="text-card-title">{m.web_developer_tools_2ed704b8()}</span>
    </div>
    <p className="text-sm text-muted mb-4">{m.default_scan_and_fix_from_your_editor_6d530658()}</p>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <CompactGroup
        id="mcp-platforms-compact"
        storageKey="mcp-platform"
        row="scan"
        label={scanLabel ?? m.default_scan_06db7812()}
        ariaLabel={m.default_choose_your_editor_9a77dc2a()}
        platforms={mcpPlatforms}
      />
      <CompactGroup
        id="skill-platforms-compact"
        storageKey="skill-platform"
        row="fix"
        label={fixLabel ?? m.default_fix_318e315e()}
        ariaLabel={m.default_choose_your_ai_coding_agent_a39de04c()}
        platforms={skillPlatforms}
      />
    </div>
  </Card>
);

/** An example of a request to a coding assistant, with the tools that it calls. */
const ToolExample = (): ReactElement => (
  <aside className="flex min-w-0 flex-col rounded-[20px] border border-border bg-base-200 p-5 sm:p-7">
    <p className="text-sm font-medium leading-5 text-muted">
      {m.web_you_ask_your_coding_assistant_2360bda6()}
    </p>
    <p className="mt-1.5 font-display text-2xl font-bold leading-[1.2] tracking-[-0.015em] text-base-content">
      {m.web_scan_example_com_and_fix_what_d17fffac()}
    </p>
    <p className="mt-6 text-sm font-medium leading-5 text-muted">
      {m.web_it_calls_isagentready_4ec04d9d()}
    </p>
    <ul className="mt-2 flex flex-col border-t border-border">
      {toolRows.map((tool) => (
        <li
          key={tool.name}
          className="flex flex-col gap-1 border-b border-border py-3.5 last:border-b-0 sm:flex-row sm:gap-4"
        >
          <code
            className={cx(
              "w-[150px] shrink-0 font-mono text-[13px] font-semibold leading-5",
              tool.tone,
            )}
          >
            {tool.name}
          </code>
          <ToolDescription text={tool.description()} />
        </li>
      ))}
    </ul>
  </aside>
);

const HeroDevTools = ({
  mcpPlatforms,
  skillPlatforms,
  scanLabel,
  fixLabel,
  headingLevel: Heading = "h2",
  docsHref = "https://github.com/isagentready/isagentready/tree/main/docs",
  editorial: _editorial,
  className,
  ...rest
}: DevToolsLayoutProps): ReactElement => (
  <section data-layout="split" className={cx("relative", className)} {...rest}>
    <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
      <Heading className="max-w-[640px] font-display text-[22px] font-extrabold leading-7 tracking-[-0.02em] text-base-content sm:text-[36px] sm:leading-none sm:tracking-[-0.03em] lg:text-[48px]">
        {m.web_scan_in_chat_fix_in_your_f558a579()}
      </Heading>
      <div className="flex flex-wrap items-center gap-2.5">
        <a
          href={docsHref}
          className={cx(
            headerActionClass,
            "border-[var(--field-border)] text-base-content hover:bg-base-content/[0.04]",
          )}
        >
          {m.web_developer_docs_272fd686()}
        </a>
        <a
          href="https://github.com/isagentready/isagentready"
          target="_blank"
          rel="noopener noreferrer"
          className={cx(
            headerActionClass,
            "border-transparent bg-ink text-ink-content hover:bg-ink/90",
          )}
        >
          {m.web_view_on_github_082d5cd6()}
        </a>
      </div>
    </div>
    <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_500px] lg:gap-14">
      <div className="flex min-w-0 flex-col gap-10">
        <HeroSection
          id="mcp-platforms-hero"
          title={
            <a
              href="https://npmx.dev/package/isagentready-mcp"
              target="_blank"
              rel="noopener noreferrer"
              className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {scanLabel ?? m.web_model_context_protocol_server_031b9a30()}
            </a>
          }
          description={m.web_let_claude_code_codex_or_any_149abe68()}
          storageKey="mcp-platform"
          row="scan"
          ariaLabel={m.default_choose_your_editor_9a77dc2a()}
          platforms={mcpPlatforms}
        />
        <HeroSection
          id="skill-platforms-devtools"
          title={
            <a
              href={skillsRepository}
              target="_blank"
              rel="noopener noreferrer"
              className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {fixLabel ?? m.web_skills_for_your_coding_assistant_704b4b59()}
            </a>
          }
          description={m.web_skill_md_packs_that_turn_findings_ca98a205()}
          storageKey="skill-platform"
          row="fix"
          ariaLabel={m.default_choose_your_ai_coding_agent_a39de04c()}
          platforms={skillPlatforms}
        />
      </div>
      <ToolExample />
    </div>
  </section>
);

/** The MCP server and the AI agent skills, with their install commands per platform. */
export const DevToolsCard = ({ variant = "hero", ...props }: DevToolsCardProps): ReactElement =>
  variant === "compact" ? <CompactDevTools {...props} /> : <HeroDevTools {...props} />;
