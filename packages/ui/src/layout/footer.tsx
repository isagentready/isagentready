import { m } from "@isagentready/i18n";
import { useState, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import { Link } from "../lib/link.tsx";
import { BrandLogo } from "./brand-logo.tsx";
import { legalNavigation, type SiteConfig } from "./site-config.ts";

export type FooterProps = Omit<ComponentPropsWithoutRef<"footer">, "className" | "children"> & {
  readonly locale?: string | undefined;
  readonly siteConfig?: SiteConfig | null | undefined;
  readonly className?: string | undefined;
  /** The year of the copyright. The default is the current year in UTC. */
  readonly year?: number | undefined;
  /** Link groups that replace the default navigation. */
  readonly links?: ReactNode;
  /** An extra item at the end of the legal links, for example a settings button. */
  readonly legalExtra?: ReactNode;
  /** Extra content below the link groups. */
  readonly children?: ReactNode;
};

const focusClass =
  "rounded-sm transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The target is 44 px high on a touch screen. The line box keeps the height of the design. */
const touchTarget =
  "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-[13px] pointer-coarse:after:content-['']";

/** The classes of a legal link in the last row. The analytics settings button uses them too. */
export const footerLinkClass = cx(
  "text-[13px] leading-4 text-muted hover:text-base-content",
  focusClass,
  touchTarget,
);

const groupLinkClass = cx(
  "block w-fit text-sm leading-[18px] text-muted hover:text-base-content",
  focusClass,
);

/** The public repository with the source code of the sites. */
export const sourceCodeUrl = "https://github.com/isagentready/isagentready";

type FooterLink = {
  readonly key: string;
  readonly label: () => string;
  /** A path without the locale, or an external URL. */
  readonly path: string;
};

type FooterGroup = {
  readonly key: string;
  readonly title: () => string;
  readonly links: ReadonlyArray<FooterLink>;
};

const groups: ReadonlyArray<FooterGroup> = [
  {
    key: "primary",
    title: m.web_product_b8b474ca,
    links: [
      { key: "scanner", label: m.web_scan_a_site_211ce844, path: "/" },
      { key: "rankings", label: m.web_public_rankings_c992dfad, path: "/rankings" },
      { key: "compare", label: m.web_compare_domains_4ab482cb, path: "/compare" },
      {
        key: "research",
        label: m.web_benchmark_report_e80705f4,
        path: "/research/state-of-agent-ready-web",
      },
      { key: "monitoring", label: m.web_continuous_monitoring_dd1cbdb2, path: "/monitoring" },
    ],
  },
  {
    key: "tools",
    title: m.web_free_tools_77576492,
    links: [
      {
        key: "robots-txt-tester",
        label: m.web_robots_txt_tester_593dd7bb,
        path: "/tools/robots-txt-tester",
      },
      {
        key: "llms-txt-generator",
        label: m.web_llms_txt_generator_050d8774,
        path: "/tools/llms-txt-generator",
      },
      {
        key: "structured-data-validator",
        label: m.web_json_ld_validator_684a52ca,
        path: "/tools/structured-data-validator",
      },
      {
        key: "checkpoints",
        label: m.web_checkpoint_index_87246fa9,
        path: "/methodology#methodology-checkpoints",
      },
      { key: "methodology", label: m.web_methodology_2027_01_9753a3a1, path: "/methodology" },
    ],
  },
  {
    key: "resources",
    title: m.web_developers_af006940,
    links: [
      { key: "cli", label: m.web_cli_reference_eef44f7a, path: "/developers#developer-cli" },
      { key: "sdk", label: m.web_typescript_sdk_ec6a74e8, path: "/developers#developer-sdk" },
      { key: "mcp", label: m.web_mcp_server_18cc9660, path: "/developers#mcp-platforms-hero" },
      { key: "ci", label: m.web_github_actions_29cb10c3, path: "/developers#developer-ci" },
      {
        key: "scanner-identity",
        label: m.web_scanner_identity_90591047,
        path: "/scanner-identity",
      },
    ],
  },
  {
    key: "company",
    title: m.web_company_363afb2a,
    links: [
      { key: "audits", label: m.web_site_audits_39_or_99_ca291e13, path: "/audits" },
      {
        key: "interfaces",
        label: m.web_agent_interfaces_dc97bf10,
        path: "/developers#developer-protocols",
      },
      { key: "changelog", label: m.web_changelog_ca46b7d7, path: "/methodology#changelog" },
      { key: "source", label: m.web_github_agpl_3_0_05671ad9, path: sourceCodeUrl },
      { key: "contact", label: m.web_contact_bart_6247423c, path: "/contact" },
    ],
  },
];

const isPresent = (node: ReactNode): boolean =>
  node !== undefined && node !== null && node !== false;

/** An internal link with the locale, or an external link in a new tab. */
const GroupLink = ({
  link,
  locale,
}: {
  readonly link: FooterLink;
  readonly locale: string;
}): ReactElement =>
  link.path.startsWith("https://") ? (
    <a href={link.path} target="_blank" rel="noopener noreferrer" className={groupLinkClass}>
      {keepNamesWhole(link.label())}
    </a>
  ) : (
    <Link href={`/${locale}${link.path}`} className={groupLinkClass}>
      {keepNamesWhole(link.label())}
    </Link>
  );

const LinkGroup = ({
  group,
  locale,
}: {
  readonly group: FooterGroup;
  readonly locale: string;
}): ReactElement => (
  <div data-footer-navigation={group.key} className="min-w-0">
    <h2 className="text-label">{group.title()}</h2>
    <ul className="mt-3 space-y-3 pointer-coarse:mt-0 pointer-coarse:space-y-0">
      {group.links.map((link) => (
        <li key={link.key} className="pointer-coarse:py-[13px]">
          <GroupLink link={link} locale={locale} />
        </li>
      ))}
    </ul>
  </div>
);

/** The default link groups. The benchmark link needs a published report. */
const DefaultLinks = ({
  locale,
  siteConfig,
}: {
  readonly locale: string;
  readonly siteConfig: SiteConfig | null;
}): ReactElement => {
  const showResearch = siteConfig === null || siteConfig.navLinks.includes("research");
  return (
    <div className="grid min-w-0 flex-1 gap-x-6 min-[360px]:grid-cols-[repeat(2,minmax(min-content,1fr))] gap-y-8 md:grid-cols-4 lg:gap-x-5 xl:gap-x-10">
      {groups.map((group) => (
        <LinkGroup
          key={group.key}
          locale={locale}
          group={
            showResearch
              ? group
              : { ...group, links: group.links.filter((link) => link.key !== "research") }
          }
        />
      ))}
    </div>
  );
};

const Brand = ({ name }: { readonly name: string }): ReactElement => (
  <div className="lg:w-[248px] lg:shrink-0 xl:w-[330px]">
    <div className="flex items-center gap-2.5">
      <BrandLogo className="h-[23.6px] w-[34px] shrink-0" />
      <span className="font-display text-2xl leading-none font-extrabold tracking-[-0.01em] uppercase">
        {name}
      </span>
    </div>
    <p className="mt-3.5 max-w-[300px] text-sm leading-[1.65] text-muted">
      {keepNamesWhole(m.web_the_agent_readiness_scanner_for_the_17e834dd())}
    </p>
  </div>
);

/**
 * Draws a line before an item of the bottom row, in the middle of the gap. The row clips the
 * line of an item at the start of a line, so a line never stands alone at a line edge.
 */
const dividedClass =
  "relative before:absolute before:top-1/2 before:-left-[7.5px] before:h-3.5 before:w-px before:-translate-y-1/2 before:bg-border";

/** A hyphenated name, for example "2027-01" or "AGPL-3.0". */
const hyphenatedName = /([\p{L}\p{N}.]+(?:-[\p{L}\p{N}.]+)+)/u;

/** Keeps each hyphenated name on one line. A browser can otherwise break the line after the hyphen. */
const keepNamesWhole = (text: string): ReactNode =>
  text.split(hyphenatedName).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );

/** The privacy link and the settings button. The contact link is in the company group. */
const LegalLinks = ({
  locale,
  extra,
}: {
  readonly locale: string;
  readonly extra: ReactNode;
}): ReactElement => (
  <ul data-footer-navigation="legal" className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
    {legalNavigation.map((link) => (
      <li key={link.key} className="flex">
        <Link href={`/${locale}${link.path}`} className={footerLinkClass}>
          {link.label()}
        </Link>
      </li>
    ))}
    {isPresent(extra) && <li className="flex">{extra}</li>}
  </ul>
);

/** The site footer with the logo, the link groups and the copyright. */
export const Footer = ({
  locale = "en",
  siteConfig = null,
  className,
  year,
  links,
  legalExtra,
  children,
  ...rest
}: FooterProps): ReactElement => {
  const [currentYear] = useState(() => new Date().getUTCFullYear());
  return (
    <footer className={cx("mt-auto w-full px-4 pt-24 pb-10 sm:px-6 xl:px-16", className)} {...rest}>
      <div
        data-theme="dark"
        className="mx-auto flex max-w-[1312px] flex-col gap-[34px] rounded-[20px] bg-ink px-6 pt-10 pb-6 text-base-content sm:px-11 sm:pt-11 sm:pb-[26px]"
      >
        <div className="flex flex-col gap-10 lg:flex-row">
          <Brand name={siteConfig?.displayName ?? "ISAGENTREADY"} />
          {isPresent(links) ? (
            <div className="flex min-w-0 flex-1 flex-wrap gap-10 lg:gap-16">{links}</div>
          ) : (
            <DefaultLinks locale={locale} siteConfig={siteConfig} />
          )}
        </div>
        {isPresent(children) && <div>{children}</div>}
        <div className="flex flex-col gap-4 border-t border-border pt-[22px] text-[13px] leading-4 text-muted lg:flex-row lg:items-center lg:justify-between">
          <p>
            {keepNamesWhole(
              m.web_year_name_open_source_under_agpl_e1d71835({
                year: year ?? currentYear,
                name: siteConfig?.name ?? "IsAgentReady",
              }),
            )}
          </p>
          <div className="-m-1 flex flex-wrap items-center gap-x-3.5 gap-y-3 overflow-hidden p-1">
            <LegalLinks locale={locale} extra={legalExtra} />
            <span className={cx("flex", dividedClass)}>
              <a
                href={sourceCodeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cx("font-semibold text-base-content", focusClass, touchTarget)}
              >
                GitHub
              </a>
            </span>
            <span className={dividedClass}>
              {keepNamesWhole(m.web_methodology_2027_01_report_4_0_05467b39())}
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
};
