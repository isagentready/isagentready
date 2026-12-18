import { m } from "@isagentready/i18n";
import { useState, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { cx } from "../lib/cx.ts";
import { Link } from "../lib/link.tsx";
import { BrandLogo } from "./brand-logo.tsx";
import { type SiteConfig } from "./site-config.ts";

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

/** The classes of a footer link. A button in the link list uses them too. */
export const footerLinkClass =
  "text-sm text-current/70 hover:text-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring rounded-sm transition-colors duration-200";

const footerMetaLinkClass =
  "rounded-sm font-semibold text-current/80 hover:text-current transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The public repository with the source code of the sites. */
export const sourceCodeUrl = "https://github.com/isagentready/isagentready";

type FooterCopy = {
  readonly product: string;
  readonly freeTools: string;
  readonly developers: string;
  readonly company: string;
  readonly scanSite: string;
  readonly publicRankings: string;
  readonly compareDomains: string;
  readonly benchmarkReport: string;
  readonly continuousMonitoring: string;
  readonly robotsTxtTester: string;
  readonly llmsTxtGenerator: string;
  readonly jsonLdValidator: string;
  readonly methodology: string;
  readonly scannerIdentity: string;
  readonly siteAudits: string;
  readonly about: string;
  readonly contact: string;
  readonly privacy: string;
  readonly github: string;
  readonly methodologyReport: string;
};

const footerCopy: Readonly<Record<"en" | "nl", FooterCopy>> = {
  en: {
    product: "PRODUCT",
    freeTools: "FREE TOOLS",
    developers: "DEVELOPERS",
    company: "COMPANY",
    scanSite: "Scan a site",
    publicRankings: "Public rankings",
    compareDomains: "Compare domains",
    benchmarkReport: "Benchmark report",
    continuousMonitoring: "Continuous monitoring",
    robotsTxtTester: "robots.txt tester",
    llmsTxtGenerator: "llms.txt generator",
    jsonLdValidator: "JSON-LD validator",
    methodology: "Methodology 2027-01",
    scannerIdentity: "Scanner identity",
    siteAudits: "Site audits",
    about: "About",
    contact: "Contact",
    privacy: "Privacy",
    github: "GitHub",
    methodologyReport: "Methodology 2027-01, report 4.0",
  },
  nl: {
    product: "PRODUCT",
    freeTools: "GRATIS TOOLS",
    developers: "ONTWIKKELAARS",
    company: "BEDRIJF",
    scanSite: "Scan een site",
    publicRankings: "Openbare ranglijst",
    compareDomains: "Domeinen vergelijken",
    benchmarkReport: "Benchmarkrapport",
    continuousMonitoring: "Doorlopende monitoring",
    robotsTxtTester: "robots.txt-tester",
    llmsTxtGenerator: "llms.txt-generator",
    jsonLdValidator: "JSON-LD-validator",
    methodology: "Methodologie 2027-01",
    scannerIdentity: "Scanneridentiteit",
    siteAudits: "Site-audits",
    about: "Over ons",
    contact: "Contact",
    privacy: "Privacy",
    github: "GitHub",
    methodologyReport: "Methodologie 2027-01, rapport 4.0",
  },
};

const copyFor = (locale: string): FooterCopy => (locale === "nl" ? footerCopy.nl : footerCopy.en);

/** The link to the source code. It opens the repository in a new tab. */
const SourceCodeLink = (): ReactElement => (
  <a
    href={sourceCodeUrl}
    target="_blank"
    rel="noopener noreferrer"
    className={cx(footerLinkClass, "inline-flex items-center gap-1")}
  >
    {m.web_source_code_64d688bf()}
    <span className="ph-arrow-up-right-bold size-3" aria-hidden="true" />
  </a>
);

const isPresent = (node: ReactNode): boolean =>
  node !== undefined && node !== null && node !== false;

type FooterLink = { readonly key: string; readonly label: string; readonly path: string };

const LinkGroup = ({
  title,
  links,
  extra,
  ...rest
}: {
  readonly title: string;
  readonly links: ReadonlyArray<FooterLink>;
  readonly extra?: ReactNode;
  readonly "data-footer-navigation": string;
}): ReactElement => (
  <div {...rest} className="min-w-0">
    <Eyebrow as="h2" tone="inherit" className="mb-4">
      {title}
    </Eyebrow>
    <ul className="space-y-3">
      {links.map((link) => (
        <li key={link.key}>
          <Link href={link.path} className={footerLinkClass}>
            {link.label}
          </Link>
        </li>
      ))}
      {isPresent(extra) && <li>{extra}</li>}
    </ul>
  </div>
);

const DefaultLinks = ({
  locale,
  siteConfig,
  legalExtra,
}: {
  readonly locale: string;
  readonly siteConfig: SiteConfig | null;
  readonly legalExtra: ReactNode;
}): ReactElement => {
  const copy = copyFor(locale);
  const path = (rest: string): string => `/${locale}${rest}`;
  const showResearch = siteConfig === null || siteConfig.navLinks.includes("research");
  const productLinks: ReadonlyArray<FooterLink> = [
    { key: "scanner", label: copy.scanSite, path: path("/") },
    { key: "rankings", label: copy.publicRankings, path: path("/rankings") },
    { key: "compare", label: copy.compareDomains, path: path("/compare") },
    ...(showResearch
      ? [
          {
            key: "research",
            label: copy.benchmarkReport,
            path: path("/research/state-of-agent-ready-web"),
          },
        ]
      : []),
    { key: "monitoring", label: copy.continuousMonitoring, path: path("/monitoring") },
  ];
  const toolLinks: ReadonlyArray<FooterLink> = [
    {
      key: "robots-txt-tester",
      label: copy.robotsTxtTester,
      path: path("/tools/robots-txt-tester"),
    },
    {
      key: "llms-txt-generator",
      label: copy.llmsTxtGenerator,
      path: path("/tools/llms-txt-generator"),
    },
    {
      key: "structured-data-validator",
      label: copy.jsonLdValidator,
      path: path("/tools/structured-data-validator"),
    },
    { key: "methodology", label: copy.methodology, path: path("/methodology") },
  ];
  const developerLinks: ReadonlyArray<FooterLink> = [
    { key: "developers", label: copy.developers, path: path("/developers") },
    { key: "scanner-identity", label: copy.scannerIdentity, path: path("/scanner-identity") },
  ];
  const companyLinks: ReadonlyArray<FooterLink> = [
    { key: "audits", label: copy.siteAudits, path: path("/audits") },
    { key: "about", label: copy.about, path: path("/about") },
    { key: "contact", label: copy.contact, path: path("/contact") },
    { key: "privacy", label: copy.privacy, path: path("/privacy") },
  ];
  return (
    <>
      <LinkGroup data-footer-navigation="primary" title={copy.product} links={productLinks} />
      <LinkGroup data-footer-navigation="tools" title={copy.freeTools} links={toolLinks} />
      <LinkGroup
        data-footer-navigation="resources"
        title={copy.developers}
        links={developerLinks}
        extra={<SourceCodeLink />}
      />
      <LinkGroup
        data-footer-navigation="legal"
        title={copy.company}
        links={companyLinks}
        extra={legalExtra}
      />
    </>
  );
};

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
  const copy = copyFor(locale);
  return (
    <footer
      className={cx("mt-auto w-full content-product px-4 sm:px-6 pb-8 pt-4", className)}
      {...rest}
    >
      <div className="rounded-[20px] bg-ink text-ink-content dark:bg-base-200 dark:text-base-content border border-base-content/10 px-6 py-10 sm:px-12 sm:py-12">
        <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-5 lg:gap-8">
          <div className="min-w-0 sm:col-span-2 lg:col-span-1">
            <div className="flex items-center gap-2.5">
              <BrandLogo className="size-6" />
              <span className="text-display text-xl">
                {siteConfig?.displayName ?? "ISAGENTREADY"}
              </span>
            </div>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-current/70">
              {m.web_scan_your_website_for_ai_agent_15f15f1d()}
            </p>
            <p className="mt-2 text-xs text-current/70">
              {`${m.default_by_79728d4e()} `}
              <Link
                href={`/${locale}/about`}
                className="rounded-sm underline underline-offset-2 transition-colors hover:text-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                Bart Waardenburg
              </Link>
            </p>
          </div>
          {isPresent(links) ? (
            <div className="flex flex-wrap gap-10 sm:col-span-2 lg:col-span-4 lg:gap-16">
              {links}
            </div>
          ) : (
            <DefaultLinks locale={locale} siteConfig={siteConfig} legalExtra={legalExtra} />
          )}
        </div>
        {isPresent(children) && <div className="mt-8">{children}</div>}
        {siteConfig?.crossLink !== null && siteConfig?.crossLink !== undefined && (
          <div className="mt-8 text-sm text-current/70">
            <a
              href={siteConfig.crossLink}
              className="rounded-sm underline underline-offset-2 transition-colors hover:text-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {siteConfig.crossLinkLabel}
            </a>
          </div>
        )}
        <div className="mt-10 pt-6 border-t border-current/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-current/60">
          <span>
            {`© ${m.default_year_name_all_rights_reserved_9d4d3a75({
              year: year ?? currentYear,
              name: siteConfig?.name ?? "IsAgentReady",
            })}`}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={sourceCodeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={footerMetaLinkClass}
            >
              {copy.github}
            </a>
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-current/15" />
            <span>{copy.methodologyReport}</span>
          </div>
        </div>
      </div>
    </footer>
  );
};
