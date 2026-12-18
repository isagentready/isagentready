/**
 * The branding and navigation of the sites. A port of `Isagentready.SiteConfig` for the layout.
 */
import { m } from "@isagentready/i18n";

type NavGroupKey = "primary" | "resources";

type NavigationItem = {
  readonly key: string;
  readonly group: NavGroupKey;
  readonly label: () => string;
  readonly path: string;
  readonly icon: string;
  /** Shown only when a site explicitly lists the key in `siteConfig.navLinks`. */
  readonly optIn?: boolean | undefined;
};

export type SiteConfig = {
  readonly name: string;
  readonly displayName: string;
  readonly tagline: () => string;
  readonly navLinks: ReadonlyArray<string>;
  readonly crossLink: string | null;
  /** The label of the cross link. The Elixir application shows this text as it is. */
  readonly crossLinkLabel: string | null;
};

const navigation: ReadonlyArray<NavigationItem> = [
  {
    key: "scanner",
    group: "primary",
    label: m.default_scanner_5b0fcf03,
    path: "/",
    icon: "ph-scan-duotone",
  },
  {
    key: "rankings",
    group: "primary",
    label: m.default_rankings_5b47265c,
    path: "/rankings",
    icon: "ph-trophy-duotone",
  },
  {
    key: "compare",
    group: "primary",
    label: m.default_compare_d78c5032,
    path: "/compare",
    icon: "ph-arrows-left-right-duotone",
  },
  {
    key: "blog",
    group: "primary",
    label: m.default_blog_59fc08a3,
    path: "/blog",
    icon: "ph-article-duotone",
  },
  {
    key: "monitoring",
    group: "resources",
    label: m.default_monitoring_f3139ce5,
    path: "/monitoring",
    icon: "ph-bell-duotone",
  },
  {
    key: "methodology",
    group: "resources",
    label: m.web_methodology_0d8d520a,
    path: "/methodology",
    icon: "ph-book-open-duotone",
    optIn: true,
  },
  {
    key: "research",
    group: "resources",
    label: m.default_research_eb3549aa,
    path: "/research/state-of-agent-ready-web",
    icon: "ph-flask-duotone",
  },
  {
    key: "tools",
    group: "resources",
    label: m.default_tools_80ca776a,
    path: "/tools",
    icon: "ph-wrench-duotone",
  },
  {
    key: "developers",
    group: "resources",
    label: m.default_developers_5c865c60,
    path: "/developers",
    icon: "ph-code-duotone",
  },
  {
    key: "about",
    group: "resources",
    label: m.default_about_82b26a00,
    path: "/about",
    icon: "ph-info-duotone",
  },
];

/** The site audit link that the layout adds after the navigation of the main site. */
const siteAudit: NavigationItem = {
  key: "audits",
  group: "resources",
  label: m.default_site_audit_bb668c67,
  path: "/audits",
  icon: "ph-list-checks-bold",
};

/** The legal links of the footer. The contact page is in the company group of the footer. */
export const legalNavigation: ReadonlyArray<{
  readonly key: string;
  readonly label: () => string;
  readonly path: string;
}> = [{ key: "privacy", label: m.default_privacy_c4af02ed, path: "/privacy" }];

export type NavLink = {
  readonly key: string;
  readonly label: string;
  readonly path: string;
  readonly icon: string;
};
export type NavGroup = {
  readonly key: NavGroupKey;
  readonly label: string;
  readonly links: ReadonlyArray<NavLink>;
};

/** The links of a site with the locale prefix. Without a site config, the links of all destinations. */
export const navLinks = (
  siteConfig: SiteConfig | null,
  locale: string,
): ReadonlyArray<NavLink & { readonly group: NavGroupKey }> =>
  [
    ...navigation.filter((item) =>
      siteConfig === null ? item.optIn !== true : siteConfig.navLinks.includes(item.key),
    ),
    ...((siteConfig?.crossLink ?? null) === null ? [siteAudit] : []),
  ].map((item) => ({
    key: item.key,
    group: item.group,
    label: item.label(),
    path: `/${locale}${item.path}`,
    icon: item.icon,
  }));

/** The navigation groups with their links. A group without links is left out. */
export const navGroups = (
  links: ReadonlyArray<NavLink & { readonly group: NavGroupKey }>,
): ReadonlyArray<NavGroup> =>
  [
    { key: "primary" as const, label: m.default_main_navigation_22be1d4c() },
    { key: "resources" as const, label: m.default_resources_58cd2764() },
  ]
    .map((group) => ({ ...group, links: links.filter((link) => link.group === group.key) }))
    .filter((group) => group.links.length > 0);

const stripLocale = (path: string): string => {
  if (path === "/en" || path === "/nl") {
    return "/";
  }
  return path.replace(/^\/(?:en|nl)\//, "/");
};

/** True when the current path belongs to the link. The scanner link also owns the scan pages. */
export const activePath = (path: string, currentPath: string | null | undefined): boolean => {
  const base = stripLocale(path);
  const current = currentPath ?? "";
  return base === "/"
    ? current === "/" || current === "/scan" || current.startsWith("/scan/")
    : current.startsWith(base);
};
