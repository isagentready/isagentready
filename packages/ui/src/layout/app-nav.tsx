import { m } from "@isagentready/i18n";
import {
  useEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type FormEvent,
  type ReactElement,
} from "react";
import { CompanyBadge } from "../atoms/company-badge.tsx";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { IconButton } from "../atoms/icon-button.tsx";
import { LetterGrade } from "../atoms/letter-grade.tsx";
import { Tabs } from "../atoms/tabs.tsx";
import { Button } from "../core/button.tsx";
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
import { LanguageToggle, setLocaleEvent, ThemeToggle } from "./toggles.tsx";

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
};

const dispatchToSubNav = (type: string, focusTarget: string | null): void => {
  document
    .getElementById("sub-nav")
    ?.dispatchEvent(
      new CustomEvent(type, { detail: focusTarget === null ? {} : { focus_target: focusTarget } }),
    );
};

const NavBrand = ({
  locale,
  displayName,
}: {
  readonly locale: string;
  readonly displayName: string;
}): ReactElement => (
  <Link
    href={`/${locale}/`}
    className="flex items-center gap-2.5 shrink-0 group rounded-lg"
    aria-label={`${displayName} home`}
  >
    <BrandLogo className="size-10 lg:size-9 transition-transform duration-200 group-hover:scale-105" />
    <span className="text-display text-xl lg:text-lg hidden sm:inline">{displayName}</span>
  </Link>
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
      className={cx(
        "relative z-1 flex items-center gap-1.5 px-3 py-2 rounded-full",
        "text-sm font-medium whitespace-nowrap select-none",
        "text-base-content/65 transition-colors duration-200",
        "hover:text-base-content/85",
        "focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2",
        "active:scale-[0.97] active:duration-[60ms]",
        "xl:gap-2 xl:px-[1.125rem] xl:py-2.5 xl:text-[0.9375rem]",
        active && "text-base-content",
      )}
      aria-current={active ? "page" : undefined}
    >
      <span
        className={cx(
          link.icon,
          "size-4 transition-colors duration-200",
          active && "text-primary drop-shadow-[0_0_4px_oklch(from_var(--color-primary)_l_c_h/0.3)]",
        )}
        aria-hidden="true"
      />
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
        "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium",
        "hover:bg-base-content/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        active && "bg-primary/8 text-primary",
        !active && "text-base-content/65",
      )}
      aria-current={active ? "page" : undefined}
    >
      <Icon name={link.icon} className="size-4 shrink-0" aria-hidden="true" />
      <span data-nav-label="">{link.label}</span>
    </Link>
  );
};

const DesktopResourceNav = ({
  links,
  currentPath,
}: {
  readonly links: ReadonlyArray<NavLink>;
  readonly currentPath: string;
}): ReactElement => {
  const active = links.some((link) => activePath(link.path, currentPath));
  return (
    <details id="nav-resources" data-resources-disclosure="" className="nav-resources relative z-2">
      <summary
        className={cx(
          "nav-resources-trigger flex items-center gap-1.5 px-3 py-2.5 rounded-full cursor-pointer",
          "text-sm font-medium whitespace-nowrap select-none list-none",
          "text-base-content/65 hover:text-base-content/85",
          "focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2",
          "xl:gap-2 xl:px-[1.125rem] xl:py-2.5 xl:text-[0.9375rem]",
          active && "text-base-content",
        )}
        aria-current={active ? "page" : undefined}
      >
        <Icon
          name="ph-folder-open-duotone"
          className="nav-resources-icon size-4"
          aria-hidden="true"
        />
        <span>{m.default_resources_58cd2764()}</span>
        <Icon
          name="ph-caret-down-bold"
          className="nav-resources-caret size-3.5"
          aria-hidden="true"
        />
      </summary>
      <div className="nav-resources-panel absolute right-0 top-[calc(100%+0.75rem)] flex w-64 flex-col gap-2 rounded-2xl p-2">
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
    <>
      <div data-desktop-navigation="" className="hidden lg:block flex-1 min-w-3" />
      <nav
        ref={ref}
        id="nav-track"
        data-desktop-navigation=""
        className="hidden lg:flex relative items-stretch gap-0 bg-base-content/5 rounded-full p-1"
        aria-label={m.default_main_navigation_22be1d4c()}
        data-active-selector=':scope > a[aria-current="page"], :scope > details > summary[aria-current="page"]'
      >
        <div
          id="nav-track-indicator"
          data-tab-indicator=""
          className={cx(
            "segmented-indicator",
            "absolute top-1 bottom-1 w-0 rounded-full opacity-0 pointer-events-none",
            "bg-white shadow-[0_1px_3px_oklch(0%_0_0/0.1),0_0_0_0.5px_oklch(0%_0_0/0.06)]",
            "will-change-[left,width]",
          )}
          aria-hidden="true"
        />
        {linksOf(groups, "primary").map((link) => (
          <DesktopNavLink key={link.key} link={link} currentPath={currentPath} />
        ))}
        {resources.length > 0 && <DesktopResourceNav links={resources} currentPath={currentPath} />}
      </nav>
      <div data-desktop-navigation="" className="hidden lg:block flex-1 min-w-3" />
    </>
  );
};

const ScanButton = ({
  id,
  className,
}: {
  readonly id: string;
  readonly className?: string;
}): ReactElement => (
  <Button
    id={id}
    data-nav-scan-trigger=""
    aria-expanded="false"
    aria-controls="sub-nav"
    variant="outline"
    size="sm"
    shape="pill"
    onClick={() => dispatchToSubNav("sub-nav:toggle-search", `#${id}`)}
    className={cx("min-h-11 min-w-[7.5rem] justify-center", className)}
  >
    <Icon name="ph-scan-bold" className="size-4" />
    {` ${m.web_scan_now_1d74dd36()}`}
  </Button>
);

const NavActions = ({ siteConfig }: { readonly siteConfig: SiteConfig | null }): ReactElement => (
  <>
    {siteConfig?.crossLink !== null && siteConfig?.crossLink !== undefined && (
      <a
        data-desktop-navigation=""
        href={siteConfig.crossLink}
        className="hidden lg:flex items-center gap-1.5 text-xs font-medium text-base-content/65 hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring rounded-sm transition-colors duration-200 whitespace-nowrap"
      >
        <Icon name="ph-arrow-square-out" className="size-3.5" />
        {siteConfig.crossLinkLabel}
      </a>
    )}
    <div data-desktop-navigation="" className="hidden lg:flex items-center gap-2 shrink-0">
      <IconButton
        id="nav-settings-desktop"
        data-nav-settings-trigger=""
        aria-expanded="false"
        aria-controls="sub-nav"
        icon="ph-gear-six"
        label={m.default_settings_e3b2cb7e()}
        variant="ghost"
        size="lg"
        onClick={() => dispatchToSubNav("sub-nav:toggle-settings", "#nav-settings-desktop")}
      />
      <ScanButton id="nav-scan-desktop" className="h-12" />
    </div>
    <div data-mobile-nav-actions="" className="lg:hidden flex-1 pointer-events-none" />
    <div
      data-mobile-nav-actions=""
      className="lg:hidden flex items-center gap-3 shrink-0 self-center"
    >
      <ScanButton id="nav-scan-mobile" />
      <IconButton
        id="mobile-menu-open"
        data-mobile-menu-opener=""
        icon="ph-list"
        label={m.default_open_menu_8ebb38c2()}
        variant="subtle"
        size="lg"
        aria-expanded="false"
        aria-controls="mobile-menu"
        onClick={openMobileMenu}
      />
    </div>
  </>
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
    className="sub-nav-breadcrumb flex items-center gap-2 px-4 h-12 overflow-hidden"
  >
    <Link
      href={`/${locale}/`}
      className="text-xs font-medium text-base-content/65 hover:text-base-content/80 transition-colors shrink-0"
    >
      {m.default_scanner_5b0fcf03()}
    </Link>
    <span className="text-xs text-base-content/40 shrink-0" aria-hidden="true">
      ›
    </span>
    <div className="flex items-center gap-1.5 min-w-0">
      <CompanyBadge url={`https://${navScanDomain ?? ""}`} name={navScanDomain ?? ""} size="xs" />
      <span className="text-sm font-medium truncate">{navScanDomain}</span>
    </div>
    {navScanStatus !== undefined && (
      <div className="flex items-center gap-2 ml-auto shrink-0">
        {navScanScore !== undefined && navScanGrade !== undefined && (
          <LetterGrade
            band={navScanBand}
            grade={navScanGrade}
            score={navScanScore}
            size="sm"
            orientation="horizontal"
          />
        )}
      </div>
    )}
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
    className="sub-nav-breadcrumb flex items-center gap-2 px-4 h-12 overflow-hidden"
  >
    <Link
      href={`/${locale}${breadcrumb.parentPath}`}
      className="text-xs font-medium text-base-content/65 hover:text-base-content/80 transition-colors shrink-0"
    >
      {breadcrumb.parent}
    </Link>
    <span className="text-xs text-base-content/40 shrink-0" aria-hidden="true">
      ›
    </span>
    <div className="flex items-center gap-1.5 min-w-0">
      <span className={cx(breadcrumb.icon, "size-4 opacity-40 shrink-0")} />
      <span className="text-sm font-medium truncate">{breadcrumb.label}</span>
    </div>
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
    <div className="flex items-center gap-3 pl-4 pr-2 h-12">
      <Eyebrow as="span" className="shrink-0">
        {m.default_language_5e674e45()}
      </Eyebrow>
      <Tabs
        id="settings-lang"
        mode="toggle"
        ariaLabel={m.default_language_5e674e45()}
        activeAttr="lang"
        activeSelector="html"
        onChange={(locale) =>
          window.dispatchEvent(new CustomEvent(setLocaleEvent, { detail: { value: locale } }))
        }
        size="sm"
        data-static-indicator=""
        tabs={[
          { id: "en", label: "EN", ariaLabel: "English" },
          { id: "nl", label: "NL", ariaLabel: "Nederlands" },
        ]}
      />
      <div className="flex-1" />
      <Eyebrow as="span" className="shrink-0">
        {m.default_theme_6290ccec()}
      </Eyebrow>
      <ThemeToggle id="settings-theme" size="sm" />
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

/** The classes of the parts of a mobile navigation link, for the current page and another page. */
const mobileLinkClasses = {
  active: {
    link: "!opacity-100",
    icon: "bg-primary/12 text-primary",
    label: "text-primary",
    arrow: "text-primary opacity-100 translate-x-0",
  },
  inactive: {
    link: "opacity-40 hover:opacity-100",
    icon: "bg-base-content/5 text-base-content/50 group-hover:bg-base-content/8 group-hover:text-base-content/80",
    label: undefined,
    arrow: "opacity-0 -translate-x-3 group-hover:opacity-40 group-hover:translate-x-0",
  },
} as const;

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
  const classes = mobileLinkClasses[active ? "active" : "inactive"];
  return (
    <Link
      href={link.path}
      className={cx(
        "mobile-menu-link group relative flex items-center gap-3 px-3 py-2 min-h-11 rounded-2xl",
        "text-display text-lg sm:text-2xl mobile-menu-item min-w-0",
        "focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2",
        classes.link,
      )}
      style={{ "--menu-index": index }}
      aria-current={active ? "page" : undefined}
      onClick={closeMobileMenu}
    >
      {active && (
        <span className="absolute inset-0 rounded-full bg-primary/8 -z-1" aria-hidden="true" />
      )}
      <span
        className={cx(
          "flex items-center justify-center size-9 sm:size-11 rounded-full shrink-0",
          "transition-all duration-300 ease-out",
          classes.icon,
        )}
      >
        <span className={cx(link.icon, "size-5 sm:size-6")} aria-hidden="true" />
      </span>
      <span
        data-nav-label=""
        className={cx(
          "min-w-0 break-words transition-transform duration-300 ease-out group-hover:translate-x-1",
          classes.label,
        )}
      >
        {link.label}
      </span>
      <span className={cx("ml-auto shrink-0 transition-all duration-300", classes.arrow)}>
        <Icon name="ph-arrow-right-bold" className="size-5 sm:size-6" aria-hidden="true" />
      </span>
    </Link>
  );
};

const MobileMenu = ({
  locale,
  currentPath,
  groups,
}: {
  readonly locale: string;
  readonly currentPath: string;
  readonly groups: ReadonlyArray<NavGroup>;
}): ReactElement => (
  <div
    id="mobile-menu"
    data-mobile-menu=""
    inert
    className="mobile-menu fixed inset-0 z-50 hidden flex-col bg-base-100/98 backdrop-blur-2xl"
  >
    <FocusWrap
      id="mobile-menu-focus"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-menu-title"
      className="flex flex-col h-full"
    >
      <h2 id="mobile-menu-title" className="sr-only">
        {m.default_navigation_menu_eca3ae80()}
      </h2>
      <div className="shrink-0 px-4 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top,0px))]">
        <div className="flex items-center justify-between pl-5 pr-4 py-4">
          <Link
            href={`/${locale}/`}
            className="flex items-center gap-2.5"
            aria-label={m.default_isagentready_home_0f44d022()}
            onClick={closeMobileMenu}
          >
            <BrandLogo className="size-10" />
          </Link>
          <div className="flex items-center gap-3">
            <Button
              id="mobile-menu-scan"
              data-nav-scan-trigger=""
              aria-controls="sub-nav"
              aria-expanded={false}
              variant="outline"
              size="md"
              shape="pill"
              onClick={() => {
                closeMobileMenu();
                dispatchToSubNav("sub-nav:show-search", "#nav-scan-mobile");
              }}
              className="min-w-[7.5rem] justify-center"
            >
              <Icon name="ph-scan-bold" className="size-4" />
              {` ${m.web_scan_now_1d74dd36()}`}
            </Button>
            <IconButton
              id="mobile-menu-close"
              data-mobile-menu-close=""
              icon="ph-x"
              label={m.default_close_menu_c5db823c()}
              variant="subtle"
              size="lg"
              onClick={closeMobileMenu}
            />
          </div>
        </div>
      </div>
      <nav
        className="min-h-0 flex-1 overflow-y-auto px-6 py-2 sm:px-10"
        aria-label={m.default_mobile_navigation_5d9513a1()}
      >
        {groups.map((group) => (
          <section
            key={group.key}
            data-mobile-nav-group={group.key}
            className="mobile-nav-group py-2 first:pt-0"
          >
            <Eyebrow as="h2" className="px-3 pb-1.5">
              {group.label}
            </Eyebrow>
            <div className="grid gap-1 sm:grid-cols-2">
              {group.links.map((link, index) => (
                <MobileNavLink key={link.key} link={link} currentPath={currentPath} index={index} />
              ))}
            </div>
          </section>
        ))}
      </nav>
      <div
        className="shrink-0 border-t border-base-content/10 bg-base-100/95 px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] flex items-center justify-center gap-4 mobile-menu-item"
        style={{ "--menu-index": 4 }}
      >
        <LanguageToggle id="lang-toggle-mobile" />
        <ThemeToggle id="theme-toggle-mobile" />
      </div>
    </FocusWrap>
  </div>
);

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
  className,
  ...rest
}: AppNavProps): ReactElement => {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => mountOn(ref, appShell), []);
  const groups = navGroups(navLinks(siteConfig, locale));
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
        className={cx("sticky top-0 z-40 w-full px-4 sm:px-6 pb-1", className)}
      >
        <div className="nav-island mx-auto lg:w-fit" data-nav-island="">
          <NavBrand locale={locale} displayName={siteConfig?.displayName ?? "ISAGENTREADY"} />
          <DesktopNavTrack groups={groups} currentPath={currentPath} />
          <NavActions siteConfig={siteConfig} />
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
      <MobileMenu locale={locale} currentPath={currentPath} groups={groups} />
    </>
  );
};
