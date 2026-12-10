import { m } from "@isagentready/i18n";
import { useEffect, useRef, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import { CopyButton } from "../atoms/copy-button.tsx";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { TabPanel, Tabs } from "../atoms/tabs.tsx";
import { Card } from "../cards/card.tsx";
import { platformTabs } from "../hooks/platform-tabs.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import { installTool, type InstallRow } from "../lib/usage-events.ts";
import { CommandBlock, scrollableCommand } from "./command-block.tsx";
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
  className,
}: {
  readonly id: string;
  readonly ariaLabel: string;
  readonly platforms: ReadonlyArray<Platform>;
  readonly size?: "sm" | "md";
  readonly className?: string;
}): ReactElement => (
  <Tabs
    id={id}
    mode="tabs"
    variant="chip"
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

const categoryDots: Readonly<Record<string, string>> = {
  discovery: "bg-[var(--color-cat-discovery)]",
  structured_data: "bg-[var(--color-cat-search)]",
  semantics: "bg-[var(--color-cat-semantics)]",
  agent_protocols: "bg-[var(--color-cat-protocols)]",
  security: "bg-[var(--color-cat-security)]",
};

const dotOf = (category: string | null | undefined): string =>
  categoryDots[category ?? ""] ?? "bg-base-content/30";

const externalLink =
  "inline-flex items-center gap-2 text-sm text-primary hover:text-primary/80 transition-colors duration-150";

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
          <span className={cx("size-2 rounded-full", dotOf(category))} />
          {m.web_fix_with_ai_skills_d02d9d2a()}
        </span>
        <div className="w-full min-w-0">
          <div className="flex items-center gap-2 rounded-lg bg-base-content/[0.04] px-3 py-1.5">
            {platforms.map((platform) => (
              <span
                key={platform.id}
                data-command-display=""
                data-platform={platform.id}
                data-command={platform.command}
                tabIndex={0}
                className={cx(
                  "font-mono text-xs text-base-content/65",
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
          <ul className="space-y-3">
            {failingCategories.map(([failing, label]) => (
              <li key={failing} className="flex items-center gap-3 text-sm">
                <span className={cx("size-2 rounded-full shrink-0", dotOf(failing))} />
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
            href="https://github.com/isagentready/isagentready-skills"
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

const InstallGroup = ({
  id,
  label,
  ariaLabel,
  storageKey,
  row,
  platforms,
}: {
  readonly id: string;
  readonly row: InstallRow;
  readonly label: string;
  readonly ariaLabel: string;
  readonly storageKey: string;
  readonly platforms: ReadonlyArray<Platform>;
}): ReactElement => (
  <div>
    <Eyebrow as="span" className="mb-1.5 block">
      {label}
    </Eyebrow>
    <PlatformGroup id={id} storageKey={storageKey} row={row} className="space-y-2">
      <PlatformChoice id={`${id}-tabs`} ariaLabel={ariaLabel} platforms={platforms} />
      <div className="overflow-hidden rounded-xl">
        {platforms.map((platform, index) => (
          <TabPanel
            key={platform.id}
            tabsId={`${id}-tabs`}
            tab={platform.id}
            active={index === 0}
            data-command-display=""
            data-platform={platform.id}
            data-command={platform.command}
          >
            <CommandBlock command={platform.command} snippet={installTool(platform.id)} />
          </TabPanel>
        ))}
      </div>
    </PlatformGroup>
  </div>
);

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
    <Eyebrow as="span" className="mb-1.5 block">
      {label}
    </Eyebrow>
    <PlatformChoice
      id={`${id}-tabs`}
      ariaLabel={ariaLabel}
      platforms={platforms}
      size="sm"
      className="mb-2"
    />
    <div className="rounded-lg bg-base-content/[0.04] overflow-hidden">
      <CommandPanels tabsId={`${id}-tabs`} platforms={platforms} small />
    </div>
  </PlatformGroup>
);

const featureItems = (): ReactElement => (
  <ul className="space-y-3">
    {[
      ["ph-magnifying-glass-bold", m.default_scan_any_website_directly_from_your_dcce56ba()],
      ["ph-wrench-bold", m.default_fix_failing_checks_with_ai_agent_80c12fea()],
      ["ph-arrow-clockwise-bold", m.default_re_scan_to_verify_improvements_e87f0b2b()],
    ].map(([icon, text]) => (
      <li key={icon} className="flex items-center gap-3 text-sm">
        <span className={cx(icon, "size-4 opacity-60 shrink-0")} />
        <span>{text}</span>
      </li>
    ))}
  </ul>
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
        <p className="text-sm text-base-content/65 mb-4">
          {m.default_scan_and_fix_from_your_editor_6d530658()}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <CompactGroup
            id="mcp-platforms-compact"
            storageKey="mcp-platform"
            row="scan"
            label={m.default_scan_06db7812()}
            ariaLabel={m.default_choose_your_editor_9a77dc2a()}
            platforms={mcpPlatforms}
          />
          <CompactGroup
            id="skill-platforms-compact"
            storageKey="skill-platform"
            row="fix"
            label={m.default_fix_318e315e()}
            ariaLabel={m.default_choose_your_ai_coding_agent_a39de04c()}
            platforms={skillPlatforms}
          />
        </div>
      </Card>
    );
  }
  return (
    <CtaCard
      editorial={editorial}
      badgeIcon="ph-terminal-window-bold"
      badgeText={m.web_developer_tools_2ed704b8()}
      title={
        editorial
          ? m.default_scan_and_fix_from_your_editor_b92248b4()
          : m.default_scan_and_fix_from_your_editor_afa76e54()
      }
      headingLevel={headingLevel}
      description={m.default_install_our_mcp_server_to_scan_25e26adf()}
      className={className}
      {...rest}
      features={featureItems()}
      action={
        <div className="space-y-4">
          <InstallGroup
            id="mcp-platforms-hero"
            label={scanLabel ?? m.default_scan_06db7812()}
            ariaLabel={m.default_choose_your_editor_9a77dc2a()}
            storageKey="mcp-platform"
            row="scan"
            platforms={mcpPlatforms}
          />
          <InstallGroup
            id="skill-platforms-devtools"
            label={fixLabel ?? m.default_fix_318e315e()}
            ariaLabel={m.default_choose_your_ai_coding_agent_a39de04c()}
            storageKey="skill-platform"
            row="fix"
            platforms={skillPlatforms}
          />
          <div className="flex items-center gap-4">
            <a
              href="https://npmx.dev/package/isagentready-mcp"
              target="_blank"
              rel="noopener noreferrer"
              className={externalLink}
            >
              <span className="ph-package-bold size-4" />
              <span>{m.web_mcp_server_18cc9660()}</span>
              <span className="ph-arrow-up-right-bold size-3" />
            </a>
            <a
              href="https://github.com/isagentready/isagentready-skills"
              target="_blank"
              rel="noopener noreferrer"
              className={externalLink}
            >
              <span className="ph-github-logo-bold size-4" />
              <span>{m.web_ai_skills_fa810c5d()}</span>
              <span className="ph-arrow-up-right-bold size-3" />
            </a>
          </div>
        </div>
      }
    />
  );
};
