/**
 * The 404 and 500 error pages. Keeps the site navigation and footer and uses
 * catalog copy in the active locale.
 */
import { baseLocale, isLocale, m } from "@isagentready/i18n";
import { AppNav } from "@isagentready/ui/layout/app-nav";
import { LinkProvider, type RenderLink } from "@isagentready/ui/link";
import { useContext, type ReactElement, type ReactNode } from "react";
import { AnalyticsPageElement } from "./analytics.tsx";
import { defaultShellConfig, shellSite, type ShellConfig } from "./context.ts";
import { useHydrationEnd } from "./hydration-history.ts";
import { InsidePageLayoutContext, PageFooter } from "./page-layout.tsx";
import { scanPath } from "./page-nav.ts";

const renderNativeLink: RenderLink = (props) => <a {...props} />;

const primaryActionClass = [
  "inline-flex items-center justify-center gap-2 min-h-11 px-6 py-3 rounded-full",
  "font-semibold text-sm",
  "bg-primary text-primary-content hover:-translate-y-px hover:brightness-105",
  "hover:shadow-[0_4px_12px_-2px_oklch(58%_0.15_170/0.3)] transition-all duration-200",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
].join(" ");

const secondaryActionClass = [
  "inline-flex items-center justify-center gap-2 min-h-11 px-5 py-3 rounded-full",
  "font-semibold text-sm cursor-pointer",
  "border border-base-content/15 text-base-content hover:bg-base-content/5 transition-colors duration-200",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
].join(" ");

const quickLinkClass = [
  "inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold",
  "bg-base-content/5 text-base-content/75 hover:bg-base-content/10 hover:text-base-content",
  "transition-colors duration-200",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
].join(" ");

const destinations = (): ReadonlyArray<{
  readonly path: string;
  readonly label: string;
  readonly icon: string;
}> => [
  { path: "/tools", label: m.default_free_tools_e358ab92(), icon: "ph-wrench-bold" },
  { path: "/blog", label: m.default_blog_59fc08a3(), icon: "ph-article-bold" },
  { path: "/developers", label: m.default_developers_5c865c60(), icon: "ph-code-bold" },
  { path: "/rankings", label: m.default_rankings_5b47265c(), icon: "ph-trophy-bold" },
];

type ErrorPageProps = {
  readonly locale: string;
  readonly shell?: ShellConfig | undefined;
};

const ErrorBody = ({
  locale,
  status,
  heading,
  iconBox,
  icon,
  text,
  secondaryAction,
  extra,
}: {
  readonly locale: string;
  readonly status: string;
  readonly heading: string;
  readonly iconBox: string;
  readonly icon: string;
  readonly text: string;
  readonly secondaryAction?: ReactNode;
  readonly extra?: ReactNode;
}): ReactElement => (
  <section className="flex flex-1 flex-col items-center justify-center text-center px-6 py-16">
    <div className={`flex items-center justify-center size-20 rounded-full ${iconBox} mb-6`}>
      <span className={icon} aria-hidden="true" />
    </div>
    <p className="text-label text-base-content/65 mb-2">{status}</p>
    <h1 className="text-editorial-heading text-4xl sm:text-5xl">{heading}</h1>
    <p className="text-lg text-base-content/70 mt-4 max-w-md leading-relaxed">{text}</p>
    <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
      {/* A full page load: the error page has no router state to reuse. */}
      <a href={`/${locale}`} className={primaryActionClass}>
        <span className="ph-house-bold size-4" aria-hidden="true" />
        <span>{m.web_back_to_home_34c37c0c()}</span>
      </a>
      {secondaryAction}
    </div>
    {extra}
  </section>
);

const ErrorShell = ({
  locale,
  shell = defaultShellConfig,
  children,
}: ErrorPageProps & { readonly children: ReactNode }): ReactElement => {
  useHydrationEnd();
  const site = shellSite(shell);
  const inLayout = useContext(InsidePageLayoutContext);
  if (inLayout) {
    return (
      <>
        {children}
        <PageFooter context={{ locale: isLocale(locale) ? locale : baseLocale, shell }} />
      </>
    );
  }
  return (
    <LinkProvider value={renderNativeLink}>
      <AppNav
        locale={locale}
        currentPath=""
        siteConfig={site}
        onScan={(url) => {
          window.location.assign(scanPath(locale, url));
        }}
      />
      <main id="main-content" className="relative z-0 flex flex-1 flex-col">
        {/* Installs the analytics client for the settings control of the footer. An error page
            has no public page data, so the client sends no page view. */}
        <AnalyticsPageElement
          config={shell.analytics}
          browserCoverage={shell.browserCoverage}
          page={null}
        />
        {children}
        <PageFooter context={{ locale: isLocale(locale) ? locale : baseLocale, shell }} />
      </main>
    </LinkProvider>
  );
};

export const NotFoundPage = ({ locale, shell }: ErrorPageProps): ReactElement => (
  <ErrorShell locale={locale} shell={shell}>
    <ErrorBody
      locale={locale}
      status="404"
      heading={m.web_page_not_found_0b8d46ad()}
      iconBox="bg-base-content/[0.06] text-base-content/50"
      icon="ph-magnifying-glass size-10"
      text={m.default_the_page_you_re_looking_for_8cae68b7()}
      extra={
        <nav
          aria-label={m.web_helpful_destinations_66a6b278()}
          className="mt-10 flex flex-wrap items-center justify-center gap-2 max-w-md"
        >
          {destinations().map((item) => (
            <a key={item.path} href={`/${locale}${item.path}`} className={quickLinkClass}>
              <span className={`${item.icon} size-3.5 text-primary`} aria-hidden="true" />
              <span>{item.label}</span>
            </a>
          ))}
        </nav>
      }
    />
  </ErrorShell>
);

export const ServerErrorPage = ({ locale, shell }: ErrorPageProps): ReactElement => (
  <ErrorShell locale={locale} shell={shell}>
    <ErrorBody
      locale={locale}
      status="500"
      heading={m.web_server_error_fb449e16()}
      iconBox="bg-error/10 text-error"
      icon="ph-warning-circle size-10"
      text={m.default_something_went_wrong_on_our_end_e14302d9()}
      secondaryAction={
        <button
          type="button"
          className={secondaryActionClass}
          onClick={() => window.location.reload()}
        >
          <span className="ph-arrow-clockwise-bold size-4" aria-hidden="true" />
          <span>{m.web_try_again_79dded10()}</span>
        </button>
      }
    />
  </ErrorShell>
);
