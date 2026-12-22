import { createFileRoute } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import type { ReactElement } from "react";
import { routeHead } from "../../../pages/scan/head.ts";
import type { ScanPageSite } from "../../../pages/scan/paths.ts";
import { scanExportResponse, postResponse, withStatus } from "../../../pages/scan/requests.ts";
import {
  headInputOf,
  pageScanData,
  pageScanQueryOf,
  type PageFailure,
  pageQueryOf,
  postOfServerContext,
  routeData,
  scanRouteNav,
} from "../../../pages/scan/route-data.ts";
import { ScanRouteView } from "../../../pages/scan/route-view.tsx";
import {
  loadEnteredPage,
  loadPageScan,
  loadScanPage,
} from "../../../pages/scan/server-functions.ts";
import { pageHead } from "../../../shell/head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";

/**
 * `/:locale/scan/*domain_path`: a port of `ScanLive`. The latest scan of a domain, one stored
 * scan at `<domain>/snapshots/<scan id>`, or a scan of one page at `<domain>/pages/<scan id>`.
 * `POST` handles the scan forms and the report form without JavaScript; `GET ?export=` downloads
 * the Markdown or the prompt of a completed report.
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

/** The data of a site scan path, or `null` for another path. */
const scanPageOf = async (
  query: ReturnType<typeof pageQueryOf>,
): Promise<Awaited<ReturnType<typeof loadScanPage>> | null> =>
  query === null ? null : loadScanPage({ data: query });

/** The page of `?page=` for the latest scan of a domain, or `null`. */
const enteredPage = async (
  query: ReturnType<typeof pageQueryOf>,
  url: string | undefined,
): Promise<Awaited<ReturnType<typeof loadEnteredPage>>> =>
  query === null || query.scanId !== null || url === undefined
    ? null
    : loadEnteredPage({ data: { url, domain: query.domain } }).catch(() => null);

/** The data of a page scan path, or `null` for another path. */
const pageScanOf = async (
  query: ReturnType<typeof pageScanQueryOf>,
): Promise<Awaited<ReturnType<typeof loadPageScan>> | null> =>
  query === null ? null : loadPageScan({ data: query });

type Search = {
  readonly compare_to?: string;
  /** The page scan of this path was started before, and its result is recent. */
  readonly notice?: "recent";
  /** The URL of the page that the visitor entered before the scan of its site. */
  readonly page?: string;
};

const PageView = (): ReactElement => {
  const context = Route.useRouteContext();
  const data = Route.useLoaderData();
  const { notice } = Route.useSearch();
  const { entered } = Route.useRouteContext();
  const site: ScanPageSite = context.shell.siteKey;
  const { locale } = context;
  return (
    <>
      {data !== undefined && "model" in data && (
        <ScanRouteView
          data={data}
          locale={locale}
          site={site}
          repeated={notice === "recent"}
          entered={entered}
        />
      )}
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/scan/$")({
  validateSearch: (search: Readonly<Record<string, unknown>>): Search => ({
    ...(typeof search["compare_to"] === "string" ? { compare_to: search["compare_to"] } : {}),
    ...(search["notice"] === "recent" ? { notice: "recent" } : {}),
    ...(typeof search["page"] === "string" ? { page: search["page"] } : {}),
  }),
  // A new `?page=` follows the start of a scan, so the loader must read the scan again.
  loaderDeps: ({ search }) => ({
    compareTo: search.compare_to ?? null,
    page: search.page ?? null,
  }),
  beforeLoad: async ({ params, context, search, ...rest }) => {
    const { locale } = context;
    const site = context.shell.siteKey;
    const query = pageQueryOf(params._splat, search.compare_to, locale, site);
    const [scanPage, entered, pageScan] = await Promise.all([
      scanPageOf(query),
      enteredPage(query, search.page),
      pageScanOf(pageScanQueryOf(params._splat, locale, site)),
    ]);
    return {
      nav: scanRouteNav(scanPage, pageScan !== null, site),
      scanPage,
      entered,
      pageScan,
      scanPost: postOfServerContext(Reflect.get(rest, "serverContext")),
    };
  },
  loader: ({ context }) => {
    const data =
      context.pageScan === null
        ? routeData(context.scanPage, context.scanPost)
        : pageScanData(context.pageScan, context.scanPost);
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
      routeHead(match.context.shell.siteKey, match.context.locale, headInputOf(loaderData)),
    ),
  server: {
    handlers: {
      GET: ({ request, params, next }) => scanExportResponse(request, params, () => next()),
      POST: ({ request, params, next }) =>
        postResponse(request, params, (context) =>
          Promise.resolve(next({ context })).then((result) => withStatus(result, context)),
        ),
    },
  },
  component: PageView,
});
