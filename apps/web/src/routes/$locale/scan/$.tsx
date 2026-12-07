import { createFileRoute } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import type { ReactElement } from "react";
import { routeHead } from "../../../pages/scan/head.ts";
import type { ScanPageSite } from "../../../pages/scan/paths.ts";
import { scanExportResponse, postResponse, withStatus } from "../../../pages/scan/requests.ts";
import {
  headInputOf,
  type PageFailure,
  pageQueryOf,
  postOfServerContext,
  routeData,
  scanNav,
} from "../../../pages/scan/route-data.ts";
import { ScanPageView } from "../../../pages/scan/scan-page.tsx";
import { loadScanPage } from "../../../pages/scan/server-functions.ts";
import { pageHead } from "../../../shell/head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";

/**
 * `/:locale/scan/*domain_path`: a port of `ScanLive`. The latest scan of a domain, or one stored
 * scan at `<domain>/snapshots/<scan id>`. `POST` handles the scan form and the report form without
 * JavaScript; `GET ?export=` downloads the Markdown or the prompt of a completed report.
 */

/** Sets the status of a missing or failed page on the server. In the browser it does nothing. */
const pageStatus = createIsomorphicFn()
  .server((failure: PageFailure | "not-found") => {
    if (failure === "not-found") {
      setResponseStatus(404, "Not Found");
      return;
    }
    if (failure.kind === "rate-limited") {
      setResponseStatus(429, "Too Many Requests");
      setResponseHeader("retry-after", String(failure.retryAfterSeconds));
      return;
    }
    setResponseStatus(503, "Service Unavailable");
  })
  .client(() => undefined);

type Search = { readonly compare_to?: string };

const PageView = (): ReactElement => {
  const context = Route.useRouteContext();
  const data = Route.useLoaderData();
  const site: ScanPageSite = context.shell.siteKey;
  return (
    <>
      {data !== undefined && "model" in data && (
        <ScanPageView
          model={data.model}
          locale={context.locale}
          site={site}
          post={data.post}
          failure={data.failure}
        />
      )}
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/scan/$")({
  validateSearch: (search: Readonly<Record<string, unknown>>): Search =>
    typeof search["compare_to"] === "string" ? { compare_to: search["compare_to"] } : {},
  loaderDeps: ({ search }) => ({ compareTo: search.compare_to ?? null }),
  beforeLoad: async ({ params, context, search, ...rest }) => {
    const query = pageQueryOf(
      params._splat,
      search.compare_to,
      context.locale,
      context.shell.siteKey,
    );
    const scanPage = query === null ? null : await loadScanPage({ data: query });
    const model = scanPage?.ok === true ? scanPage.data : null;
    return {
      nav: scanNav(model, context.shell.siteKey),
      scanPage,
      scanPost: postOfServerContext(Reflect.get(rest, "serverContext")),
    };
  },
  loader: ({ context }) => {
    const data = routeData(context.scanPage, context.scanPost);
    if (data.notFound) {
      pageStatus("not-found");
    }
    if (data.failure !== null) {
      pageStatus(data.failure);
    }
    return data;
  },
  head: ({ match, loaderData }) =>
    pageHead(
      match,
      routeHead(match.context.shell.siteKey, match.context.locale, ...headInputOf(loaderData)),
    ),
  server: {
    handlers: {
      GET: ({ request, params, next }) => scanExportResponse(request, params, () => next()),
      POST: ({ request, params, next }) =>
        postResponse(request, params, (context) =>
          Promise.resolve(next({ context })).then((result) =>
            withStatus(result, context.scanPostStatus),
          ),
        ),
    },
  },
  component: PageView,
});
