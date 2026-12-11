import { m } from "@isagentready/i18n";
import { useState, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { cx } from "../lib/cx.ts";
import { Link } from "../lib/link.tsx";
import { BrandLogo } from "./brand-logo.tsx";
import {
  legalNavigation,
  navGroups,
  navLinks,
  type NavGroup,
  type SiteConfig,
} from "./site-config.ts";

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

const groupLabels: Readonly<Record<NavGroup["key"], () => string>> = {
  primary: m.default_product_b8b474ca,
  resources: m.default_resources_2ab978e4,
};

/** The classes of a footer link. A button in the link list uses them too. */
export const footerLinkClass =
  "text-sm text-current/65 hover:text-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring rounded-sm transition-colors duration-200";

/** The public repository with the source code of the sites. */
export const sourceCodeUrl = "https://github.com/isagentready/isagentready";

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
  <div {...rest}>
    <Eyebrow as="h2" className="mb-4">
      {title}
    </Eyebrow>
    <ul className="space-y-2.5">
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
}): ReactElement => (
  <>
    {navGroups(navLinks(siteConfig, locale)).map((group) => (
      <LinkGroup
        key={group.key}
        data-footer-navigation={group.key}
        title={groupLabels[group.key]()}
        links={group.links}
        extra={group.key === "resources" ? <SourceCodeLink /> : null}
      />
    ))}
    <LinkGroup
      data-footer-navigation="legal"
      title={m.default_legal_a8d05938()}
      extra={legalExtra}
      links={legalNavigation.map((item) => ({
        key: item.key,
        label: item.label(),
        path: `/${locale}${item.path}`,
      }))}
    />
  </>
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
    <footer
      className={cx(
        "mt-auto bg-ink text-ink-content dark:bg-base-200 dark:text-base-content",
        className,
      )}
      {...rest}
    >
      <div className="content-product px-4 sm:px-6 py-12">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10 md:gap-8">
          <div className="md:col-span-5 lg:col-span-4">
            <div className="flex items-center gap-2.5">
              <BrandLogo className="size-8" />
              <span className="text-display text-lg">
                {siteConfig?.displayName ?? "ISAGENTREADY"}
              </span>
            </div>
            <p className="mt-4 text-sm text-current/65 leading-relaxed max-w-xs">
              {m.web_scan_your_website_for_ai_agent_15f15f1d()}
            </p>
            <p className="mt-2 text-xs text-current/65">
              {`${m.default_by_79728d4e()} `}
              <Link
                href={`/${locale}/about`}
                className="hover:text-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring rounded-sm transition-colors underline underline-offset-2"
              >
                Bart Waardenburg
              </Link>
            </p>
          </div>
          <div className="md:col-span-7 lg:col-span-8 flex flex-wrap gap-12 md:gap-16 md:justify-end">
            {isPresent(links) ? (
              links
            ) : (
              <DefaultLinks locale={locale} siteConfig={siteConfig} legalExtra={legalExtra} />
            )}
          </div>
        </div>
        {isPresent(children) && <div className="mt-8">{children}</div>}
        {siteConfig?.crossLink !== null && siteConfig?.crossLink !== undefined && (
          <div className="mt-8 text-center text-sm text-current/65">
            <a href={siteConfig.crossLink} className="link link-hover">
              {siteConfig.crossLinkLabel}
            </a>
          </div>
        )}
        <div className="mt-12 pt-6 border-t border-current/5 text-center text-xs text-current/65">
          <span>
            {`© ${m.default_year_name_all_rights_reserved_9d4d3a75({
              year: year ?? currentYear,
              name: siteConfig?.name ?? "IsAgentReady",
            })}`}
          </span>
        </div>
      </div>
    </footer>
  );
};
