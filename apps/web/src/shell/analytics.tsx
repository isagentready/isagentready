/**
 * The analytics parts of the shell: the consent banner of `root.html.heex`, the page element of
 * `app.html.heex` and the public page metadata of `IsagentreadyWeb.Analytics.page/1`.
 * The client module loads after hydration and only when analytics has a configuration.
 */
import type { Locale } from "@isagentready/i18n";
import { Button } from "@isagentready/ui/core/button";
import { footerLinkClass } from "@isagentready/ui/layout/footer";
import { useEffect, useRef, type ReactElement } from "react";
import { createAnalyticsBridge, installAnalytics } from "../client/analytics.ts";
import { attempt } from "../client/attempt.ts";
import type { BrowserCoverageController } from "../client/browser-coverage.ts";
import type { AnalyticsConfig, BrowserCoverageConfig } from "./context.ts";
import { isLeadPath } from "./leads-private.ts";
import { isMonitoringTokenPath } from "./monitoring-private.ts";

/** The copy of the banner. Phoenix writes it inline per locale, outside Gettext. */
const copy = {
  en: {
    title: "Anonymous analytics",
    body: "May we measure visits, scanner use and anonymous client diagnostics with PostHog and Fallow Cloud? We store a random session ID in this browser. No recordings, email addresses or scanned domains. You can change your choice at any time.",
    privacy: "Privacy statement",
    allow: "Allow analytics",
    decline: "Decline analytics",
    settings: "Analytics settings",
  },
  nl: {
    title: "Anonieme statistieken",
    body: "Mogen we bezoeken, gebruik van de scanner en anonieme clientdiagnostiek meten met PostHog en Fallow Cloud? We bewaren een willekeurig sessienummer in deze browser. Geen opnames, e-mailadressen of gescande domeinen. Je kunt je keuze altijd aanpassen.",
    privacy: "Privacyverklaring",
    allow: "Toestaan",
    decline: "Weigeren",
    settings: "Analyticsinstellingen",
  },
} as const satisfies Record<Locale, Record<string, string>>;

const publicPaths = new Set([
  "/",
  "/about",
  "/contact",
  "/privacy",
  "/scanner-identity",
  "/blog",
  "/rankings",
  "/compare",
  "/developers",
  "/methodology",
  "/tools",
  "/tools/robots-txt-tester",
  "/tools/llms-txt-generator",
  "/tools/structured-data-validator",
  "/research/state-of-agent-ready-web",
]);

const collapsed = ["/scan", "/compare", "/rankings", "/research/state-of-agent-ready-web"];

const checkpointIdPattern = /^ia\.[a-z0-9-]+$/;
const methodologyVersionPattern = /^\d{4}-\d{2}(?:-\d{2})?$/;

export type AnalyticsPageData = {
  readonly path: string;
  readonly locale: string;
  readonly blog_slug?: string;
};

/** Verified identifiers from the matched route, never taken raw from the URL. */
type AnalyticsRouteData = {
  readonly blogSlug?: string | undefined;
  readonly checkpointId?: string | undefined;
  readonly methodologyVersion?: string | undefined;
};

/** A blog post is public with its slug. */
const blogPage = (
  locale: Locale,
  path: string,
  blogSlug: string | undefined,
): AnalyticsPageData | null =>
  path.startsWith("/blog/") && blogSlug !== undefined
    ? { path: `/${locale}/blog/${blogSlug}`, locale, blog_slug: blogSlug }
    : null;

/** A methodology version or checkpoint page is public only with a verified slug from its loader. */
const methodologyPage = (
  locale: Locale,
  path: string,
  checkpointId: string | undefined,
  methodologyVersion: string | undefined,
): AnalyticsPageData | null => {
  if (
    path.startsWith("/methodology/checkpoints/") &&
    checkpointId !== undefined &&
    checkpointIdPattern.test(checkpointId)
  ) {
    return { path: `/${locale}/methodology/checkpoints/${checkpointId}`, locale };
  }
  if (
    path.startsWith("/methodology/") &&
    methodologyVersion !== undefined &&
    methodologyVersionPattern.test(methodologyVersion)
  ) {
    return { path: `/${locale}/methodology/${methodologyVersion}`, locale };
  }
  return null;
};

/**
 * `Analytics.page/1`: the public metadata of a page. Private areas give null, and a scan,
 * compare, rankings or research path collapses to its section, so no domain leaves the browser.
 */
export const analyticsPage = (
  locale: Locale,
  path: string,
  routeData: AnalyticsRouteData = {},
): AnalyticsPageData | null => {
  const section = publicPaths.has(path)
    ? path
    : collapsed.find((prefix) => path.startsWith(`${prefix}/`));
  if (section !== undefined) {
    return { path: `/${locale}${section}`, locale };
  }
  return (
    blogPage(locale, path, routeData.blogSlug) ??
    methodologyPage(locale, path, routeData.checkpointId, routeData.methodologyVersion)
  );
};

type Bridge = ReturnType<typeof createAnalyticsBridge>;

const BROWSER_COVERAGE_SAMPLE_RATE = 0.1;

let bridge: Bridge | null = null;
let consentPermitted = false;
let checkLiveConsent: () => boolean = () => false;
let activeCoverageConfig: BrowserCoverageConfig | null = null;
let coverageController: BrowserCoverageController | null = null;
let coverageControllerKey: string | null = null;
let coverageLoadId = 0;
let sessionCoverageSampled: boolean | null = null;
let hadUnconsentedState = false;
let pendingCoverageRoute: string | null = null;

export const isPrivateTokenPath = (pathname: string): boolean =>
  isLeadPath(pathname) || isMonitoringTokenPath(pathname);

const coverageKey = (config: BrowserCoverageConfig): string =>
  `${config.projectId}|${config.commitSha}|${config.endpoint}|${config.apiKey}`;

const isCoverageCurrentlyPermitted = (): boolean =>
  consentPermitted &&
  activeCoverageConfig !== null &&
  checkLiveConsent() &&
  !isPrivateTokenPath(window.location.pathname);

/** Reconciles the browser coverage collectors with the latest consent state and route config. */
const syncBrowserCoverage = (): void => {
  const config = activeCoverageConfig;
  if (!isCoverageCurrentlyPermitted() || config === null) {
    hadUnconsentedState = true;
    pendingCoverageRoute = null;
    coverageLoadId += 1;
    coverageController?.setEnabled(false);
    return;
  }
  // Sample once per session before downloading the beacon chunk or installing any hooks.
  sessionCoverageSampled ??= Math.random() < BROWSER_COVERAGE_SAMPLE_RATE;
  if (!sessionCoverageSampled) {
    return;
  }
  const key = coverageKey(config);
  if (coverageController !== null && coverageControllerKey === key) {
    coverageController.setEnabled(true);
    return;
  }
  coverageController?.setEnabled(false);
  coverageController = null;
  coverageControllerKey = null;
  const loadId = (coverageLoadId += 1);
  const initiallyUnconsented = hadUnconsentedState;
  void import("../client/browser-coverage.ts")
    .then(({ createBrowserCoverageController }) => {
      if (loadId !== coverageLoadId || !isCoverageCurrentlyPermitted()) {
        return;
      }
      if (activeCoverageConfig === null || coverageKey(activeCoverageConfig) !== key) {
        return;
      }
      coverageController = createBrowserCoverageController(activeCoverageConfig, {
        isPermitted: isCoverageCurrentlyPermitted,
        sampleRate: 1,
        initiallyUnconsented,
      });
      coverageControllerKey = key;
      coverageController.setEnabled(true);
      if (pendingCoverageRoute !== null) {
        coverageController.trackRoute(pendingCoverageRoute);
        pendingCoverageRoute = null;
      }
    })
    .catch(() => undefined);
};

const recordBrowserCoverageRoute = (
  effectiveCoverage: BrowserCoverageConfig | null,
  pagePath: string | null,
): void => {
  if (effectiveCoverage === null || pagePath === null) {
    return;
  }
  if (coverageController !== null) {
    coverageController.trackRoute(pagePath);
    return;
  }
  pendingCoverageRoute = pagePath;
};

/** The bridge of the analytics client. The first call installs the consent controls. */
const analyticsBridge = (
  config: AnalyticsConfig | null,
  browserCoverage: BrowserCoverageConfig | null,
): Bridge => {
  activeCoverageConfig = isPrivateTokenPath(window.location.pathname) ? null : browserCoverage;
  const consentHandler =
    browserCoverage === null
      ? undefined
      : (permitted: boolean, isCurrentlyPermitted: () => boolean): void => {
          consentPermitted = permitted;
          checkLiveConsent = isCurrentlyPermitted;
          if (!permitted) {
            hadUnconsentedState = true;
          }
          syncBrowserCoverage();
        };
  bridge ??= createAnalyticsBridge(
    Promise.resolve(installAnalytics(config, window, document, consentHandler)),
  );
  syncBrowserCoverage();
  return bridge;
};

/** The page with the scan form that started a scan. Only these pages count a scan request. */
export type ScanOrigin =
  | { readonly type: "home" }
  | { readonly type: "about" }
  | { readonly type: "blog"; readonly slug: string };

/**
 * Reports an accepted scan to the analytics client, as `push_scan_requested/3` of `ScanHelpers`.
 * The event holds the result, the origin and the locale of the form, never the domain. Without a
 * configuration, the page has no bridge and the call does nothing. A browser error stays here: it
 * must never stop the navigation to the report.
 */
export const reportScanRequested = (
  origin: ScanOrigin,
  locale: string,
  scanId: string,
  result: "created" | "active" | "cooldown",
): void => {
  attempt(() =>
    bridge?.("requested", {
      scan_id: scanId,
      request_id: crypto.randomUUID(),
      result,
      origin_type: origin.type,
      locale,
      ...(origin.type === "blog" ? { blog_slug: origin.slug } : {}),
    }),
  );
};

/**
 * The hidden page element. After each navigation it reports the page view to the client. The
 * `screen` is the page that the visitor still sees during a navigation; usage events use it.
 */
export const AnalyticsPageElement = ({
  config,
  browserCoverage = null,
  page,
  screen = page,
  pageKey,
  scanId,
  scanStatus,
}: {
  readonly config: AnalyticsConfig | null;
  readonly browserCoverage?: BrowserCoverageConfig | null | undefined;
  readonly page: AnalyticsPageData | null;
  readonly screen?: AnalyticsPageData | null | undefined;
  /** The key of the page view. Without it, the client uses the pathname of the browser. */
  readonly pageKey?: string | undefined;
  readonly scanId?: string | undefined;
  readonly scanStatus?: string | undefined;
}): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  const encoded = JSON.stringify(page);
  const encodedScreen = JSON.stringify(screen);
  const pagePath = page?.path ?? null;
  useEffect(() => {
    const element = ref.current;
    const currentPath = pageKey ?? location.pathname;
    const effectiveCoverage =
      isPrivateTokenPath(currentPath) || isPrivateTokenPath(location.pathname)
        ? null
        : browserCoverage;
    if ((config === null && effectiveCoverage === null) || element === null) {
      activeCoverageConfig = null;
      syncBrowserCoverage();
      return;
    }
    analyticsBridge(config, effectiveCoverage)(
      "view",
      {
        analyticsPage: element.dataset["analyticsPage"],
        analyticsScanId: element.dataset["analyticsScanId"],
        analyticsScanStatus: element.dataset["analyticsScanStatus"],
        analyticsScreen: element.dataset["analyticsScreen"],
      },
      currentPath,
    );
    recordBrowserCoverageRoute(effectiveCoverage, pagePath);
  }, [config, browserCoverage, encoded, encodedScreen, pageKey, pagePath, scanId, scanStatus]);
  return (
    <div
      id="analytics-page"
      ref={ref}
      hidden
      data-analytics-page={encoded}
      data-analytics-screen={encodedScreen}
      data-analytics-scan-id={scanId}
      data-analytics-scan-status={scanStatus}
    />
  );
};

/**
 * Keeps the height of the open banner in `--consent-height` on the root element. A hidden banner
 * has the height 0. `styles.css` reserves that space, so the banner never covers the control with
 * the keyboard focus (WCAG 2.4.11) or the end of the page. In a short viewport the banner is not
 * fixed, so nothing uses the height there.
 */
export const trackConsentHeight = (banner: HTMLElement): (() => void) => {
  const root = document.documentElement;
  const observer = new ResizeObserver(() => {
    root.style.setProperty("--consent-height", `${banner.offsetHeight}px`);
  });
  observer.observe(banner);
  return () => {
    observer.disconnect();
    root.style.removeProperty("--consent-height");
  };
};

/** The consent banner. The client shows it when consent is open. */
export const AnalyticsConsent = ({ locale }: { readonly locale: Locale }): ReactElement => {
  const text = copy[locale];
  const ref = useRef<HTMLElement>(null);
  useEffect(() => (ref.current === null ? undefined : trackConsentHeight(ref.current)), []);
  return (
    <section
      ref={ref}
      id="analytics-consent"
      data-analytics-consent=""
      hidden
      tabIndex={-1}
      aria-labelledby="analytics-consent-title"
      className="fixed bottom-4 inset-x-4 z-50 mx-auto max-h-[60dvh] max-w-xl overflow-y-auto card bg-base-100 border border-base-300 shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring print:hidden"
    >
      <div className="card-body gap-3">
        <h2 id="analytics-consent-title" className="card-title text-lg">
          {text.title}
        </h2>
        <p className="text-sm">{text.body}</p>
        <a href={`/${locale}/privacy`} className="link text-sm">
          {text.privacy}
        </a>
        <div className="card-actions">
          <Button type="button" data-analytics-allow="" variant="outline" size="sm">
            {text.allow}
          </Button>
          <Button type="button" data-analytics-decline="" variant="outline" size="sm">
            {text.decline}
          </Button>
        </div>
      </div>
    </section>
  );
};

/**
 * The settings button in the legal links of the footer. `apps/web/src/styles.css` shows it only
 * after the client marks the root element, so a browser with Do Not Track or Global Privacy
 * Control, or without JavaScript, does not show it.
 */
export const AnalyticsSettingsButton = ({ locale }: { readonly locale: Locale }): ReactElement => {
  const ref = useRef<HTMLButtonElement>(null);
  // A navigation can render a new footer while the banner is open. The new button takes the
  // state of the banner, which the analytics client keeps up to date after that.
  useEffect(() => {
    const banner = document.getElementById("analytics-consent");
    ref.current?.setAttribute("aria-expanded", String(banner !== null && !banner.hidden));
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      data-analytics-settings=""
      aria-controls="analytics-consent"
      aria-expanded="false"
      className={`${footerLinkClass} cursor-pointer text-left`}
    >
      {copy[locale].settings}
    </button>
  );
};
