import { getLocale, m } from "@isagentready/i18n";
import { preloadFontUrls } from "@isagentready/ui/fonts";
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
  useRouter,
} from "@tanstack/react-router";
import { useState, type ReactElement, type ReactNode } from "react";
import { AnalyticsConsent } from "../shell/analytics.tsx";
import type { RouterContext, ShellConfig } from "../shell/context.ts";
import { NotFoundPage, ServerErrorPage } from "../shell/error-pages.tsx";
import { notFoundHead, serverErrorHead, type Head } from "../shell/head.ts";
import { renderedUrl } from "../shell/hydration-history.ts";
import { themeScript } from "../shell/theme-script.ts";
import stylesheet from "../styles.css?url";

const skipLinkClass =
  "sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:px-4 focus:py-2 focus:bg-primary focus:text-primary-content focus:rounded-xl focus:font-display focus:font-bold focus:text-sm focus:uppercase focus:tracking-wide focus:shadow-lg focus:outline-2 focus:outline-offset-2 focus:outline-focus-ring";

const hasConsentUi = (shell: ShellConfig): boolean =>
  shell.analytics !== null || shell.browserCoverage !== null;

/**
 * The document of every page. A port of `root.html.heex`. The scroll padding keeps anchor, focus
 * and keyboard scroll targets clear of the sticky layers.
 */
const RootDocument = ({ children }: { readonly children: ReactNode }): ReactElement => {
  const router = useRouter();
  const { shell } = router.options.context;
  const nonce = router.options.ssr?.nonce;
  // The server writes the URL of the request. During the hydration, the history reports that URL
  // too, so the attribute keeps the value of the server HTML.
  const [rendered] = useState(() => renderedUrl(router.history.location));
  return (
    <html
      lang={getLocale()}
      data-rendered-url={rendered}
      className="scroll-pt-28 has-[.sub-nav-open]:scroll-pt-42"
      // The theme script sets data-theme and data-theme-choice before hydration.
      suppressHydrationWarning
    >
      <head>
        <HeadContent />
        {shell.analytics === null ? null : (
          <>
            <meta name="posthog-token" content={shell.analytics.token} />
            <meta name="posthog-host" content={shell.analytics.host} />
          </>
        )}
        <script
          nonce={nonce}
          suppressHydrationWarning
          // oxlint-disable-next-line react/no-danger -- The script text comes from this module and escapes its JSON.
          dangerouslySetInnerHTML={{ __html: themeScript() }}
        />
      </head>
      <body className="min-h-dvh flex flex-col">
        <a href="#main-content" className={skipLinkClass}>
          {m.default_skip_to_content_83d34964()}
        </a>
        {children}
        {hasConsentUi(shell) ? <AnalyticsConsent locale={getLocale()} /> : null}
        <Scripts />
      </body>
    </html>
  );
};

const rootErrorHead = (
  match: { readonly context: RouterContext },
  kind: "notFound" | "error",
): Head => {
  const headMatch = { context: { ...match.context, locale: getLocale() }, pathname: "/" };
  return kind === "notFound" ? notFoundHead(headMatch) : serverErrorHead(headMatch);
};

const RootNotFound = (): ReactElement => {
  const router = useRouter();
  return <NotFoundPage locale={getLocale()} shell={router.options.context.shell} />;
};

const RootServerError = (): ReactElement => {
  const router = useRouter();
  return <ServerErrorPage locale={getLocale()} shell={router.options.context.shell} />;
};

export const Route = createRootRouteWithContext<RouterContext>()({
  head: ({ match, matches }) => {
    const isNotFound = matches.some(
      (item) => item.status === "notFound" || item._notFound === true,
    );
    const isError = matches.some((item) => item.status === "error");
    const page = isNotFound
      ? rootErrorHead(match, "notFound")
      : isError
        ? rootErrorHead(match, "error")
        : { meta: [], links: [], scripts: [] };
    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
        { name: "theme-color", content: "#191C2B" },
        ...page.meta,
      ],
      scripts: page.scripts,
      links: [
        ...page.links,
        { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
        { rel: "icon", type: "image/x-icon", href: "/favicon.ico", sizes: "32x32" },
        { rel: "icon", type: "image/png", href: "/favicon-96x96.png", sizes: "96x96" },
        { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
        { rel: "manifest", href: "/site.webmanifest" },
        ...preloadFontUrls.map((href) => ({
          rel: "preload",
          as: "font",
          type: "font/woff2",
          crossOrigin: "anonymous" as const,
          href,
        })),
        { rel: "stylesheet", href: stylesheet },
      ],
    };
  },
  shellComponent: RootDocument,
  component: Outlet,
  notFoundComponent: RootNotFound,
  errorComponent: RootServerError,
});
