import { m } from "@isagentready/i18n";
import { useEffect, useRef, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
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

/** The minimal command display of the hero layout: a mono command box and a solid dark copy button. */
const HeroCommandPanels = ({
  tabsId,
  platforms,
}: {
  readonly tabsId: string;
  readonly platforms: ReadonlyArray<Platform>;
}): ReactElement => (
  <div className="overflow-hidden">
    {platforms.map((platform, index) => (
      <TabPanel
        key={platform.id}
        tabsId={tabsId}
        tab={platform.id}
        active={index === 0}
        data-command-display=""
        data-platform={platform.id}
        data-command={platform.command}
        className="flex items-center gap-3 rounded-xl border border-border bg-base-200 py-2 pl-[18px] pr-2"
      >
        <code
          tabIndex={0}
          className={cx("font-mono text-[13px] leading-5 text-base-content", scrollableCommand)}
        >
          {platform.command}
        </code>
        <CopyButton
          text={platform.command}
          snippet={installTool(platform.id)}
          size="sm"
          className="shrink-0 !rounded-[12px] bg-ink text-ink-content hover:brightness-110"
        />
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
  readonly description: ReactNode;
};

const toolRows: ReadonlyArray<ToolRow> = [
  {
    name: "scan_website",
    tone: "text-primary",
    description: "Scans example.com and returns the score, the grade and the purpose profiles.",
  },
  {
    name: "get_scan_results",
    tone: "text-primary",
    description: (
      <>
        {"With "}
        <span
          className="text-[13px]"
          style={{ fontFamily: "JetBrains Mono, ui-monospace, monospace" }}
        >
          only_failing
        </span>
        {", returns the failing checkpoints in priority order, each with fix steps."}
      </>
    ),
  },
  {
    name: "get_checkpoint",
    tone: "text-primary",
    description: "Reads why a checkpoint matters and what the scanner expects.",
  },
  {
    name: "fix-checkpoints",
    tone: "text-accent-strong",
    description:
      "The skill applies the fixes in your code, runs the verify command when you agree, and asks for a rescan.",
  },
];

const headerActionClass =
  "inline-flex min-h-11 items-center justify-center rounded-full px-[18px] py-[11px] text-sm font-semibold leading-[18px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const HeroSection = ({
  id,
  title,
  description,
  storageKey,
  row,
  ariaLabel,
  platforms,
  footer,
}: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly storageKey: string;
  readonly row: InstallRow;
  readonly ariaLabel: string;
  readonly platforms: ReadonlyArray<Platform>;
  readonly footer?: ReactNode;
}): ReactElement => (
  <section className="flex flex-col gap-3.5">
    <h3 className="font-display text-[26px] font-extrabold leading-[110%] tracking-tight text-base-content">
      {title}
    </h3>
    <p className="max-w-[480px] text-base leading-[155%] text-muted">{description}</p>
    <PlatformGroup id={id} storageKey={storageKey} row={row} className="flex flex-col gap-3.5">
      <PlatformChoice
        id={`${id}-tabs`}
        ariaLabel={ariaLabel}
        platforms={platforms}
        variant="underline"
        className="mt-1"
      />
      <HeroCommandPanels tabsId={`${id}-tabs`} platforms={platforms} />
      {footer}
    </PlatformGroup>
  </section>
);

/** The MCP server and the AI agent skills, with their install commands per platform. */
export const DevToolsCard = ({
  variant = "hero",
  mcpPlatforms,
  skillPlatforms,
  scanLabel,
  fixLabel,
  headingLevel = "h2",
  editorial = false,
  className,
  ...rest
}: DevToolsCardProps): ReactElement => {
  if (variant === "compact") {
    return (
      <Card size="lg" surface={editorial ? "default" : null} className={className} {...rest}>
        <div className="flex items-center gap-3 mb-3">
          <span className="ph-terminal-window-bold size-5 opacity-60" />
          <span className="text-card-title">{m.web_developer_tools_2ed704b8()}</span>
        </div>
        <p className="text-sm text-muted mb-4">
          {m.default_scan_and_fix_from_your_editor_6d530658()}
        </p>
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
  }
  const Heading = headingLevel;
  return (
    <section data-layout="split" className={cx("relative", className)} {...rest}>
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <Heading className="font-display text-3xl font-extrabold leading-[100%] tracking-[-0.02em] text-base-content sm:text-[36px]">
          Scan in chat. Fix in your editor.
        </Heading>
        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href="https://github.com/isagentready/isagentready/tree/main/docs"
            target="_blank"
            rel="noopener noreferrer"
            className={cx(
              headerActionClass,
              "border border-border text-base-content hover:bg-base-content/[0.04]",
            )}
          >
            Developer docs
          </a>
          <a
            href="https://github.com/isagentready/isagentready"
            target="_blank"
            rel="noopener noreferrer"
            className={cx(headerActionClass, "bg-ink text-ink-content hover:bg-ink/90")}
          >
            View on GitHub
          </a>
        </div>
      </div>
      <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_500px] lg:gap-14">
        <div className="flex min-w-0 flex-col gap-10">
          <HeroSection
            id="mcp-platforms-hero"
            title={scanLabel ?? "Model Context Protocol server"}
            description="Let Claude Code, Codex or any MCP client scan a domain and explain the score in chat."
            storageKey="mcp-platform"
            row="scan"
            ariaLabel={m.default_choose_your_editor_9a77dc2a()}
            platforms={mcpPlatforms}
          />
          <HeroSection
            id="skill-platforms-devtools"
            title={fixLabel ?? "Skills for your coding assistant"}
            description="SKILL.md packs that turn findings into patches for robots.txt, JSON-LD and markup. Copilot and Codex clone the skills into ~/.agents/skills."
            storageKey="skill-platform"
            row="fix"
            ariaLabel={m.default_choose_your_ai_coding_agent_a39de04c()}
            platforms={skillPlatforms}
            footer={
              <a
                href={skillsRepository}
                target="_blank"
                rel="noopener noreferrer"
                className={externalLink}
              >
                <span className="ph-github-logo-bold size-4" />
                <span>AI skills on GitHub</span>
                <span className="ph-arrow-up-right-bold size-3" />
              </a>
            }
          />
        </div>
        <aside className="flex min-w-0 flex-col rounded-[20px] border border-border bg-base-200 p-5 sm:p-7">
          <span className="text-sm font-medium leading-5 text-muted">
            You ask your coding assistant:
          </span>
          <p className="mt-2 font-display text-xl font-bold leading-[120%] tracking-[-0.015em] text-base-content">
            "Scan example.com and fix what fails."
          </p>
          <span className="mt-5 text-sm font-medium leading-5 text-muted">
            It calls IsAgentReady:
          </span>
          <div className="mt-2 flex flex-col border-t border-border">
            {toolRows.map((tool, index) => (
              <div
                key={tool.name}
                className={cx(
                  "flex flex-col gap-1 py-[14px] sm:flex-row sm:gap-4",
                  index < toolRows.length - 1 && "border-b border-border",
                )}
              >
                <div
                  className={cx(
                    "w-[150px] shrink-0 font-mono text-[13px] font-semibold leading-5",
                    tool.tone,
                  )}
                >
                  {tool.name}
                </div>
                <p className="text-sm leading-5 text-base-content">{tool.description}</p>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </section>
  );
};
