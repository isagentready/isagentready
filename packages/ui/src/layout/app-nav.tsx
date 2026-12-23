import { m } from "@isagentready/i18n";
import {
  useEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { IconButton } from "../atoms/icon-button.tsx";
import { Icon } from "../core/icon.tsx";
import { UrlInput } from "../forms/url-input.tsx";
import { appShell, closeMobileMenu, openMobileMenu } from "../hooks/app-shell.ts";
import { subNav } from "../hooks/sub-nav.ts";
import { tabNavigation } from "../hooks/tab-navigation.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import type { ScoreBand } from "../lib/helpers.tsx";
import { Link } from "../lib/link.tsx";
import { BrandLogo } from "./brand-logo.tsx";
import {
  activePath,
  navGroups,
  navLinks,
  type NavGroup,
  type NavLink,
  type SiteConfig,
} from "./site-config.ts";
import { FocusWrap } from "./focus-wrap.tsx";
import { LanguageToggle, ThemeToggle } from "./toggles.tsx";

export type Breadcrumb = {
  readonly parent: string;
  /** The path of the parent page without the locale prefix. */
  readonly parentPath: string;
  readonly icon: string;
  readonly label: string;
};

export type AppNavProps = Omit<ComponentPropsWithoutRef<"header">, "className" | "children"> & {
  readonly locale?: string | undefined;
  /** The current path, for the active link. */
  readonly currentPath: string;
  readonly siteConfig?: SiteConfig | null | undefined;
  /** The domain of a scan page. It shows the scan breadcrumb. */
  readonly navScanDomain?: string | undefined;
  /** The scan status. The breadcrumb shows the score when the scan has one. */
  readonly navScanStatus?: string | undefined;
  readonly navScanScore?: number | undefined;
  readonly navScanBand?: ScoreBand | undefined;
  readonly navScanGrade?: string | undefined;
  /** The value of the URL field of the scan search. */
  readonly navUrl?: string | undefined;
  readonly navUrlError?: string | undefined;
  /** The breadcrumb of a page that is not a scan page. */
  readonly navBreadcrumb?: Breadcrumb | undefined;
  /** Called with the URL of the scan search. */
  readonly onScan?: ((url: string) => void) | undefined;
  readonly className?: string | undefined;
  /** The loading sign of a navigation. It lies on the lower edge of the island. */
  readonly loadingSign?: ReactNode;
};

const dispatchToSubNav = (type: string, focusTarget: string | null): void => {
  document
    .getElementById("sub-nav")
    ?.dispatchEvent(
      new CustomEvent(type, { detail: focusTarget === null ? {} : { focus_target: focusTarget } }),
    );
};

/**
 * Cmd+K and Ctrl+K move the focus to the scan field of the page, as the hint in the field says.
 * A page without that field shows the scan field of the navigation.
 */
const useScanShortcut = (): void => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const command = event.metaKey || event.ctrlKey;
      if (event.key.toLowerCase() !== "k" || !command || event.altKey || event.shiftKey) {
        return;
      }
      event.preventDefault();
      const field = document.querySelector<HTMLInputElement>("main [data-scan-shortcut]");
      if (field === null) {
        dispatchToSubNav("sub-nav:show-search", "#nav-scan-desktop");
      } else {
        field.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
};

const backToTopLabel = (locale: string): string =>
  locale === "nl" ? "Terug naar boven" : "Back to top";

const NavBrand = ({
  locale,
  displayName,
}: {
  readonly locale: string;
  readonly displayName: string;
}): ReactElement => (
  <Link
    href={`/${locale}/`}
    className="flex min-h-11 items-center gap-[9px] shrink-0 group self-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    aria-label={`${displayName} home`}
  >
    <BrandLogo className="h-[15.27px] w-[22px] lg:h-[18.04px] lg:w-[26px] shrink-0 transition-transform duration-200 group-hover:scale-105" />
    <span className="font-display text-sm lg:text-base font-extrabold leading-none tracking-[0.01em] whitespace-nowrap">
      {displayName}
    </span>
  </Link>
);

const desktopLinkClasses = (active: boolean): string =>
  cx(
    "relative z-1 inline-flex items-center justify-center rounded-full py-2",
    "text-sm leading-[18px] whitespace-nowrap select-none",
    "transition-colors duration-200",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    "active:scale-[0.97] active:duration-[60ms]",
    active
      ? "bg-ink px-4 text-ink-content font-semibold dark:bg-base-content dark:text-base-100"
      : "px-3.5 text-base-content font-medium hover:bg-base-content/[0.06]",
  );

const DesktopNavLink = ({
  link,
  currentPath,
}: {
  readonly link: NavLink;
  readonly currentPath: string;
}): ReactElement => {
  const active = activePath(link.path, currentPath);
  return (
    <Link
      href={link.path}
      className={desktopLinkClasses(active)}
      aria-current={active ? "page" : undefined}
    >
      <span data-nav-label="">{link.label}</span>
    </Link>
  );
};

const ResourceNavLink = ({
  link,
  currentPath,
}: {
  readonly link: NavLink;
  readonly currentPath: string;
}): ReactElement => {
  const active = activePath(link.path, currentPath);
  return (
    <Link
      href={link.path}
      className={cx(
        "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm leading-[18px] transition-colors duration-200",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        active
          ? "bg-base-content/[0.06] text-base-content font-semibold"
          : "text-base-content/80 font-medium hover:bg-base-content/[0.06] hover:text-base-content",
      )}
      aria-current={active ? "page" : undefined}
    >
      <span data-nav-label="">{link.label}</span>
    </Link>
  );
};

/** The pages of the resources group that the menu does not list on each site. */
const unlistedResourcePaths = ["/methodology", "/scanner-identity"] as const;

const DesktopResourceNav = ({
  links,
  currentPath,
}: {
  readonly links: ReadonlyArray<NavLink>;
  readonly currentPath: string;
}): ReactElement => {
  const active = [...links.map((link) => link.path), ...unlistedResourcePaths].some((path) =>
    activePath(path, currentPath),
  );
  return (
    <details id="nav-resources" data-resources-disclosure="" className="nav-resources relative z-2">
      <summary
        className={cx(
          "nav-resources-trigger flex cursor-pointer items-center rounded-full py-2",
          "list-none text-sm leading-[18px] whitespace-nowrap select-none",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
          active
            ? "bg-ink px-4 text-ink-content font-semibold dark:bg-base-content dark:text-base-100"
            : "px-3.5 text-base-content font-medium hover:bg-base-content/[0.06]",
        )}
        aria-current={active ? "page" : undefined}
      >
        <span data-nav-label="">{m.default_resources_58cd2764()}</span>
      </summary>
      <div className="nav-resources-panel absolute right-0 top-[calc(100%+0.75rem)] flex w-64 flex-col gap-0.5 rounded-2xl p-1.5">
        {links.map((link) => (
          <ResourceNavLink key={link.key} link={link} currentPath={currentPath} />
        ))}
      </div>
    </details>
  );
};

const linksOf = (groups: ReadonlyArray<NavGroup>, key: NavGroup["key"]): ReadonlyArray<NavLink> =>
  groups.find((group) => group.key === key)?.links ?? [];

const DesktopNavTrack = ({
  groups,
  currentPath,
}: {
  readonly groups: ReadonlyArray<NavGroup>;
  readonly currentPath: string;
}): ReactElement => {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => mountOn(ref, tabNavigation), [currentPath]);
  const resources = linksOf(groups, "resources");
  return (
    <nav
      ref={ref}
      id="nav-track"
      data-desktop-navigation=""
      className="hidden lg:flex relative self-center items-center gap-0.5 rounded-full border border-base-content/[0.07] bg-base-content/[0.04] p-1"
      aria-label={m.default_main_navigation_22be1d4c()}
      data-active-selector=':scope > a[aria-current="page"], :scope > details > summary[aria-current="page"]'
    >
      <div
        id="nav-track-indicator"
        data-tab-indicator=""
        className={cx(
          "segmented-indicator",
          "absolute top-1 bottom-1 w-0 rounded-full opacity-0 pointer-events-none",
          "bg-ink dark:bg-base-content",
          "will-change-[left,width]",
        )}
        aria-hidden="true"
      />
      {linksOf(groups, "primary").map((link) => (
        <DesktopNavLink key={link.key} link={link} currentPath={currentPath} />
      ))}
      {/* A menu with one link is a needless step, so that link is in the track. */}
      {resources.length > 1 ? (
        <DesktopResourceNav links={resources} currentPath={currentPath} />
      ) : (
        resources.map((link) => (
          <DesktopNavLink key={link.key} link={link} currentPath={currentPath} />
        ))
      )}
    </nav>
  );
};

/** The sister site calls a scan an audit. */
const scanLabelOf = (siteConfig: SiteConfig | null): string =>
  (siteConfig?.crossLink ?? null) === null ? m.web_scan_now_1d74dd36() : m.web_audit_now_1f01c17e();

const NavActions = ({
  locale,
  siteConfig,
}: {
  readonly locale: string;
  readonly siteConfig: SiteConfig | null;
}): ReactElement => (
  <>
    <div
      data-desktop-navigation=""
      className="hidden lg:flex items-center gap-2 shrink-0 self-center"
    >
      {siteConfig?.crossLink !== null && siteConfig?.crossLink !== undefined && (
        <a
          href={siteConfig.crossLink}
          className="flex items-center gap-1.5 whitespace-nowrap rounded-sm px-1.5 text-sm font-semibold leading-[18px] text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {siteConfig.crossLinkLabel}
          <Icon name="ph-arrow-up-right-bold" className="size-3" aria-hidden="true" />
        </a>
      )}
      <IconButton
        id="nav-settings-desktop"
        data-nav-settings-trigger=""
        aria-expanded="false"
        aria-controls="sub-nav"
        icon="ph-gear-six-bold"
        label={m.default_settings_e3b2cb7e()}
        variant="ghost"
        size="md"
        className="border border-base-content/15 [&_span]:size-[15px]!"
        onClick={() => dispatchToSubNav("sub-nav:toggle-settings", "#nav-settings-desktop")}
      />
      <Link
        id="nav-scan-desktop"
        href={`/${locale}/#top`}
        className="inline-flex min-h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-[18px] py-[11px] text-sm font-semibold leading-[18px] text-primary-content transition-all duration-200 hover:brightness-110 active:scale-[0.97] active:duration-[60ms] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <span>{scanLabelOf(siteConfig)}</span>
        <Icon name="ph-arrow-right-bold" className="size-[15px]" aria-hidden="true" />
      </Link>
    </div>
    <div
      data-mobile-nav-actions=""
      className="lg:hidden flex flex-1 items-center justify-end self-center"
    >
      <IconButton
        id="mobile-menu-open"
        data-mobile-menu-opener=""
        icon="ph-list"
        label={m.default_open_menu_8ebb38c2()}
        variant="default"
        size="md"
        aria-expanded="false"
        aria-controls="mobile-menu"
        className="!size-[42px] border border-base-content/15"
        onClick={openMobileMenu}
      />
    </div>
  </>
);

const BackToTop = ({ locale }: { readonly locale: string }): ReactElement => (
  <a
    href="#top"
    className="flex shrink-0 items-center gap-1 rounded-sm text-[13px] font-medium leading-4 text-muted transition-colors duration-200 hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
  >
    <Icon name="ph-caret-up-bold" className="size-[13px]" aria-hidden="true" />
    <span>{backToTopLabel(locale)}</span>
  </a>
);

const CrumbDivider = (): ReactElement => (
  <span className="h-4 w-px shrink-0 bg-base-content/12" aria-hidden="true" />
);

const scoreChipTones: Readonly<Record<ScoreBand, string>> = {
  green: "border-score-high bg-score-high text-[#06231c]",
  orange: "border-score-mid bg-score-mid-tint text-score-mid-text",
  red: "border-score-low bg-score-low-tint text-score-low-text",
};

const scoreChip =
  "flex shrink-0 items-center gap-1.5 rounded-full border py-[3px] pl-1 pr-[9px] font-display text-xs font-extrabold leading-none";

const scoreChipGrade =
  "flex size-[18px] items-center justify-center rounded-full bg-white/70 text-[11px] leading-none";

const ScoreChip = ({
  band = "red",
  grade,
  score,
}: {
  readonly band?: ScoreBand | undefined;
  readonly grade: string;
  readonly score: number;
}): ReactElement => (
  <span className={cx(scoreChip, scoreChipTones[band])}>
    <span className={cx(scoreChipGrade, band !== "green" && "dark:bg-base-content/10")}>
      {grade}
    </span>
    <span>{score}</span>
  </span>
);

/** The chip of a completed scan without a score. */
const NoScoreChip = (): ReactElement => (
  <span className={cx(scoreChip, "border-[var(--field-border)] bg-base-300 text-muted")}>
    <span className="sr-only">{m.web_not_measured_no_score_4743f309()}</span>
    <span className={cx(scoreChipGrade, "dark:bg-base-content/10")} aria-hidden="true">
      ?
    </span>
    <span aria-hidden="true">N/M</span>
  </span>
);

type ScanCrumbProps = Pick<
  AppNavProps,
  "navScanDomain" | "navScanStatus" | "navScanScore" | "navScanGrade" | "navScanBand"
> & { readonly locale: string };

const ScanBreadcrumb = ({
  locale,
  navScanDomain,
  navScanStatus,
  navScanScore,
  navScanGrade,
  navScanBand,
}: ScanCrumbProps): ReactElement => (
  <div
    data-breadcrumb=""
    className="sub-nav-breadcrumb flex items-center gap-2.5 py-2 pl-[18px] pr-2.5 text-[13px] leading-4 overflow-hidden"
  >
    <Link
      href={`/${locale}/`}
      className="shrink-0 rounded-sm text-[13px] font-medium leading-4 text-muted transition-colors duration-200 hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {m.default_scanner_5b0fcf03()}
    </Link>
    <Icon
      name="ph-caret-right-bold"
      className="size-[13px] shrink-0 text-[var(--field-border)]"
      aria-hidden="true"
    />
    <span className="min-w-0 truncate font-bold">{navScanDomain}</span>
    {navScanStatus !== undefined && navScanScore !== undefined && navScanGrade !== undefined && (
      <ScoreChip band={navScanBand} grade={navScanGrade} score={navScanScore} />
    )}
    {navScanStatus === "complete" && navScanScore === undefined && <NoScoreChip />}
    <span className="flex shrink-0 items-center gap-2.5 max-sm:hidden">
      <CrumbDivider />
      <BackToTop locale={locale} />
    </span>
  </div>
);

const GenericBreadcrumb = ({
  locale,
  breadcrumb,
}: {
  readonly locale: string;
  readonly breadcrumb: Breadcrumb;
}): ReactElement => (
  <div
    data-breadcrumb=""
    className="sub-nav-breadcrumb flex items-center gap-2.5 py-2 pl-[18px] pr-2.5 text-[13px] leading-4 overflow-hidden"
  >
    <Link
      href={`/${locale}${breadcrumb.parentPath}`}
      className="shrink-0 rounded-sm text-[13px] font-medium leading-4 text-muted transition-colors duration-200 hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {breadcrumb.parent}
    </Link>
    <Icon
      name="ph-caret-right-bold"
      className="size-[13px] shrink-0 text-[var(--field-border)]"
      aria-hidden="true"
    />
    <span className="min-w-0 truncate font-bold">{breadcrumb.label}</span>
    <CrumbDivider />
    <BackToTop locale={locale} />
  </div>
);

const SubNavSearch = ({
  navUrl,
  navUrlError,
  onScan,
}: Pick<AppNavProps, "navUrl" | "navUrlError" | "onScan">): ReactElement => {
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const url = new FormData(event.currentTarget).get("nav_scan[url]");
    onScan?.(typeof url === "string" ? url : "");
  };
  return (
    <form id="nav-scan-form" onSubmit={submit} className="flex items-stretch">
      <label htmlFor="nav-scan-url" className="sr-only">
        {m.default_website_url_bd3a3811()}
      </label>
      <UrlInput
        id="nav-scan-url"
        name="nav_scan[url]"
        value={navUrl}
        placeholder={m.default_enter_website_url_ef09c32b()}
        size="sm"
        error={navUrlError}
        className="flex-1 min-w-0"
        inputClass={cx(
          "w-full h-12 pl-9 pr-3 text-sm bg-transparent text-base-content placeholder-base-content/40",
          "border-0 rounded-l-full",
          "outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
          "focus:bg-base-content/5",
          "transition-all duration-200",
        )}
        autoComplete="url"
      />
      <button
        type="submit"
        aria-label={m.default_scan_8400fc32()}
        className={cx(
          "shrink-0 h-12 px-4 rounded-r-full font-semibold text-sm",
          "bg-primary text-primary-content",
          "flex items-center gap-1.5",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
          "hover:brightness-110 active:scale-[0.97] active:duration-[60ms]",
          "transition-all duration-200",
        )}
      >
        <span className="ph-lightning-bold size-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">{m.default_scan_8400fc32()}</span>
      </button>
    </form>
  );
};

const SubNavSettings = (): ReactElement => (
  <div className="sub-nav-settings hidden" hidden aria-hidden="true" inert>
    <div className="flex items-center justify-between gap-3 px-4 h-12">
      <div className="flex items-center gap-2">
        <Eyebrow as="span" className="shrink-0">
          {m.default_language_5e674e45()}
        </Eyebrow>
        <LanguageToggle id="settings-lang" size="sm" />
      </div>
      <div className="flex items-center gap-2">
        <Eyebrow as="span" className="shrink-0">
          {m.default_theme_6290ccec()}
        </Eyebrow>
        <ThemeToggle id="settings-theme" size="sm" />
      </div>
    </div>
  </div>
);

type SubNavProps = Pick<
  AppNavProps,
  | "navScanDomain"
  | "navScanStatus"
  | "navScanScore"
  | "navScanBand"
  | "navScanGrade"
  | "navBreadcrumb"
  | "navUrl"
  | "navUrlError"
  | "onScan"
> & {
  readonly locale: string;
};

const SubNav = (props: SubNavProps): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => mountOn(ref, subNav), [props.navScanDomain, props.navBreadcrumb]);
  const onScanPage = props.navScanDomain !== undefined;
  return (
    <div
      ref={ref}
      id="sub-nav"
      data-sticky-layer=""
      className={cx(
        "sub-nav-panel",
        (onScanPage || props.navBreadcrumb !== undefined) && "sub-nav-open",
      )}
    >
      <div className="sub-nav-overflow">
        <div className="sub-nav-bar">
          {onScanPage && <ScanBreadcrumb {...props} />}
          {props.navBreadcrumb !== undefined && !onScanPage && (
            <GenericBreadcrumb locale={props.locale} breadcrumb={props.navBreadcrumb} />
          )}
          <div className="sub-nav-search hidden" hidden aria-hidden="true" inert>
            <SubNavSearch
              navUrl={props.navUrl}
              navUrlError={props.navUrlError}
              onScan={props.onScan}
            />
          </div>
          <SubNavSettings />
        </div>
      </div>
    </div>
  );
};

const SecondaryResourceOrder: ReadonlyArray<string> = [
  "methodology",
  "research",
  "tools",
  "audits",
  "monitoring",
  "developers",
  "about",
];

const secondaryResourceRank = (key: string): number => {
  const rank = SecondaryResourceOrder.indexOf(key);
  return rank === -1 ? SecondaryResourceOrder.length : rank;
};

const secondaryResourceLabel = (link: NavLink): string => {
  if (link.key === "tools") {
    return m.default_free_tools_e358ab92();
  }
  if (link.key === "audits") {
    return `${m.default_site_audit_bb668c67()}s`;
  }
  return link.label;
};

const MobileNavLink = ({
  link,
  currentPath,
  index,
}: {
  readonly link: NavLink;
  readonly currentPath: string;
  readonly index: number;
}): ReactElement => {
  const active = activePath(link.path, currentPath);
  return (
    <Link
      href={link.path}
      className={cx(
        "mobile-menu-link mobile-menu-item group relative flex min-h-11 items-center justify-between gap-3",
        "border-b border-white/10 py-3",
        "font-display text-2xl font-extrabold leading-[1.1] tracking-[-0.025em]",
        "transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        active ? "text-[#2DD4A8]" : "text-[#F0F0F0] hover:text-white",
      )}
      style={{ "--menu-index": index, minHeight: "56px" }}
      aria-current={active ? "page" : undefined}
      onClick={closeMobileMenu}
    >
      <span data-nav-label="">{link.label}</span>
      <Icon
        name="ph-arrow-right-bold"
        className={cx(
          "size-5 shrink-0 transition-transform duration-200 group-hover:translate-x-1",
          active ? "text-[#2DD4A8]" : "text-[#8A909E]",
        )}
        aria-hidden="true"
      />
    </Link>
  );
};

const MobileMenu = ({
  locale,
  currentPath,
  groups,
  displayName,
  scanLabel,
}: {
  readonly locale: string;
  readonly currentPath: string;
  readonly groups: ReadonlyArray<NavGroup>;
  readonly displayName: string;
  readonly scanLabel: string;
}): ReactElement => {
  const primaryLinks = linksOf(groups, "primary");
  const resourceLinks = [...linksOf(groups, "resources")].sort(
    (left, right) => secondaryResourceRank(left.key) - secondaryResourceRank(right.key),
  );
  return (
    <div
      id="mobile-menu"
      data-mobile-menu=""
      data-theme="dark"
      inert
      className="mobile-menu fixed inset-0 z-50 hidden flex-col bg-[#0B0D12] text-[#F0F0F0] [--focus-ring:#2DD4A8]"
    >
      <FocusWrap
        id="mobile-menu-focus"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-menu-title"
        className="flex h-full min-h-0 flex-col"
      >
        <h2 id="mobile-menu-title" className="sr-only">
          {m.default_navigation_menu_eca3ae80()}
        </h2>
        <div className="flex shrink-0 items-center justify-between gap-4 pb-2 pl-[28px] pr-[22px] pt-[max(14px,env(safe-area-inset-top,14px))]">
          <Link
            href={`/${locale}/`}
            className="flex min-h-11 items-center gap-[9px] rounded-lg text-[#F0F0F0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            aria-label={m.default_isagentready_home_0f44d022()}
            onClick={closeMobileMenu}
          >
            <BrandLogo className="h-[15.27px] w-[22px] shrink-0" />
            <span className="font-display text-sm font-extrabold leading-none tracking-[0.01em] whitespace-nowrap">
              {displayName}
            </span>
          </Link>
          <button
            id="mobile-menu-close"
            data-mobile-menu-close=""
            type="button"
            aria-label={m.default_close_menu_c5db823c()}
            onClick={closeMobileMenu}
            className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-[#F0F0F0] transition-colors duration-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            <Icon name="ph-x-bold" className="size-[18px]" aria-hidden="true" />
          </button>
        </div>
        <nav
          className="min-h-0 flex-1 overflow-y-auto px-[22px] pb-6 pt-7"
          aria-label={m.default_mobile_navigation_5d9513a1()}
        >
          <div className="flex flex-col">
            {primaryLinks.map((link, index) => (
              <MobileNavLink key={link.key} link={link} currentPath={currentPath} index={index} />
            ))}
          </div>
          {resourceLinks.length > 0 && (
            <div
              data-mobile-nav-secondary=""
              className="flex flex-wrap items-center gap-x-[18px] gap-y-2 pt-[22px]"
            >
              {resourceLinks.map((link) => {
                const active = activePath(link.path, currentPath);
                return (
                  <Link
                    key={link.key}
                    href={link.path}
                    className={cx(
                      "inline-flex min-h-11 items-center rounded-sm text-sm font-medium leading-[18px] transition-colors duration-200",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                      active ? "text-[#2DD4A8]" : "text-[#8A909E] hover:text-[#F0F0F0]",
                    )}
                    aria-current={active ? "page" : undefined}
                    onClick={closeMobileMenu}
                  >
                    <span data-nav-label="">{secondaryResourceLabel(link)}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </nav>
        <div
          className="shrink-0 border-t border-base-content/10 px-[22px] pb-[max(34px,env(safe-area-inset-bottom,34px))] pt-5"
          style={{ borderTopColor: "rgba(255, 255, 255, 0.08)" }}
        >
          <Link
            id="mobile-menu-scan"
            href={`/${locale}/#top`}
            onClick={closeMobileMenu}
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-full bg-[#2DD4A8] px-6 py-[15px] text-base font-semibold leading-5 text-[#06231C] transition-all duration-200 hover:brightness-105 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            <span>{scanLabel}</span>
            <Icon name="ph-arrow-right-bold" className="size-[17px]" aria-hidden="true" />
          </Link>
          <div className="mt-[18px] flex items-center justify-between gap-4">
            <LanguageToggle id="lang-toggle-mobile" size="sm" />
            <ThemeToggle id="theme-toggle-mobile" size="sm" />
          </div>
        </div>
      </FocusWrap>
    </div>
  );
};

/**
 * The floating navigation island with the segmented navigation, the settings, the scan button,
 * the sub-navigation panel and the mobile menu.
 */
export const AppNav = ({
  locale = "en",
  currentPath,
  siteConfig = null,
  navScanDomain,
  navScanStatus,
  navScanScore,
  navScanGrade,
  navScanBand,
  navUrl,
  navUrlError,
  navBreadcrumb,
  onScan,
  loadingSign,
  className,
  ...rest
}: AppNavProps): ReactElement => {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => mountOn(ref, appShell), []);
  useScanShortcut();
  const groups = navGroups(navLinks(siteConfig, locale));
  const displayName = siteConfig?.displayName ?? "ISAGENTREADY";
  return (
    <>
      <div
        id="nav-sentinel"
        className="absolute top-0 h-px w-full pointer-events-none"
        aria-hidden="true"
      />
      <header
        {...rest}
        ref={ref}
        // The shell behaviours find the header by this id. Like in Phoenix, it wins over an `id` prop.
        id="app-header"
        data-sticky-layer=""
        className={cx("sticky z-40 w-full px-4 sm:px-6", className)}
      >
        <div
          className="nav-island mx-auto !items-center !gap-3 !py-1.5 !pl-4 !pr-1.5 lg:!gap-[22px] lg:!py-[7px] lg:!pl-[22px] lg:!pr-[7px] lg:w-fit"
          data-nav-island=""
        >
          <NavBrand locale={locale} displayName={displayName} />
          <div
            data-desktop-navigation=""
            className="hidden lg:block w-px h-5 shrink-0 self-center bg-base-content/12"
            aria-hidden="true"
          />
          <DesktopNavTrack groups={groups} currentPath={currentPath} />
          <div
            data-desktop-navigation=""
            className="hidden lg:block w-px h-5 shrink-0 self-center bg-base-content/12"
            aria-hidden="true"
          />
          <NavActions locale={locale} siteConfig={siteConfig} />
          {loadingSign}
        </div>
        <SubNav
          locale={locale}
          navScanDomain={navScanDomain}
          navScanStatus={navScanStatus}
          navScanScore={navScanScore}
          navScanBand={navScanBand}
          navScanGrade={navScanGrade}
          navBreadcrumb={navBreadcrumb}
          navUrl={navUrl}
          navUrlError={navUrlError}
          onScan={onScan}
        />
      </header>
      <MobileMenu
        locale={locale}
        currentPath={currentPath}
        groups={groups}
        displayName={displayName}
        scanLabel={scanLabelOf(siteConfig)}
      />
    </>
  );
};
