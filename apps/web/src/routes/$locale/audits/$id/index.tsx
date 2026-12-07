import { m } from "@isagentready/i18n";
import { createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { type ReactElement, useEffect, useRef } from "react";
import {
  isLive,
  NoticeFlash,
  noticeOf,
  type Notice,
  OrderCard,
  orderRequest,
  progressKey,
  ReportSection,
} from "../../../../pages/site-audit.tsx";
import { workerEnv } from "../../../../server/env.ts";
import { internalApi } from "../../../../server/internal-api.ts";
import {
  loadOrder,
  type OrderView,
  parseCookies,
  tokenFor,
} from "../../../../server/site-audits.ts";
import { siteAuditHead } from "../../../../pages/site-audit-head.ts";
import { notFoundHead } from "../../../../shell/head.ts";
import { PageFooter } from "../../../../shell/page-layout.tsx";
import { PRIVATE_MARK } from "../../../../shell/site-audit-session.ts";

/**
 * The time between two looks at the state of a live order. A page step
 * of the crawl takes seconds, so a shorter time shows nothing new.
 */
const POLL_MS = 5_000;

/**
 * The view of the order for the token of this browser. A missing order and
 * a missing right give the same answer.
 */
const loadAuditOrder = createServerFn({ method: "GET" })
  .validator(orderRequest)
  .handler(async ({ data }): Promise<OrderView | null> => {
    // The pipeline gives this answer the private headers of the audit pages.
    setResponseHeader(PRIVATE_MARK, "1");
    const token = tokenFor(parseCookies(getRequest().headers.get("cookie")), data.id);
    const loaded = await loadOrder(internalApi(workerEnv()), data.id, token, data.reports);
    return loaded.ok ? loaded.data : null;
  });

/**
 * The progressive part of the page: while the order is live, the page asks
 * for its state each 5 seconds and reloads its data on a change. The status
 * line is a live region; when the order leaves a live state, the focus
 * moves to it, so a keyboard or screen reader user hears the result.
 */
const useOrderProgress = (view: OrderView): React.RefObject<HTMLParagraphElement | null> => {
  const router = useRouter();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const previous = useRef(view.state);
  useEffect(() => {
    if (previous.current !== view.state && isLive(previous.current) && !isLive(view.state)) {
      statusRef.current?.focus();
    }
    previous.current = view.state;
  }, [view.state]);
  useEffect(() => {
    if (!view.live) {
      return undefined;
    }
    const known = progressKey(view);
    const timer = setInterval(() => {
      void loadAuditOrder({ data: { id: view.id, reports: false } }).then(async (next) =>
        next !== null && progressKey(next) !== known ? router.invalidate() : undefined,
      );
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [view, router]);
  return statusRef;
};

/** The loader data of a found order. A 404 has no `view`. */
const isFound = <A extends object>(
  loaded: A | undefined,
): loaded is Extract<A, { readonly view: OrderView }> => loaded !== undefined && "view" in loaded;

/** Port of `SiteAuditLive` with an order: the private order page. */
const OrderPage = (): ReactElement | null => {
  const loaded = Route.useLoaderData();
  return isFound(loaded) ? <Order view={loaded.view} /> : null;
};

const Order = ({ view }: { readonly view: OrderView }): ReactElement => {
  const context = Route.useRouteContext();
  const { notice } = Route.useSearch();
  const statusRef = useOrderProgress(view);
  const base = `/${context.locale}/audits/${view.id}`;
  return (
    <>
      <section
        className="content-product px-4 sm:px-6 py-12 sm:py-20"
        aria-labelledby="audit-heading"
      >
        <h1 id="audit-heading" className="text-editorial-heading text-4xl sm:text-5xl mt-3">
          {m.web_site_readiness_audit_3fc9d30f()}
        </h1>
        <NoticeFlash notice={notice ?? null} />
        <div className="mt-10 space-y-8">
          <OrderCard view={view} base={base} locale={context.locale} statusRef={statusRef} />
          {view.report !== null && <ReportSection view={view} report={view.report} base={base} />}
        </div>
      </section>
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/audits/$id/")({
  // A missing notice stays out of the search, so `/:locale/audits` keeps its URL.
  validateSearch: (search: Record<string, unknown>): { readonly notice?: Notice } => {
    const notice = noticeOf(search["notice"]);
    return notice === null ? {} : { notice };
  },
  loader: async ({ params }) => {
    const view = await loadAuditOrder({ data: { id: params.id, reports: true } });
    return view === null ? notFound() : { view };
  },
  head: ({ match, loaderData }) =>
    loaderData === undefined ? notFoundHead(match) : siteAuditHead(match),
  component: OrderPage,
});
