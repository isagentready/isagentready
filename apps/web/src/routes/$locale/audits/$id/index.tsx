import { m } from "@isagentready/i18n";
import { createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import { type ReactElement, useEffect, useRef, useState } from "react";
import {
  isLive,
  NoticeFlash,
  noticeSearch,
  OrderUnavailable,
  progressKey,
} from "../../../../pages/site-audit.tsx";
import { PageWash } from "../../../../pages/monitoring/parts.tsx";
import { OrderCard } from "../../../../pages/site-audit-order.tsx";
import { ReportHeader, ReportSection } from "../../../../pages/site-audit-report.tsx";
import { loadAuditOrder } from "../../../../server/audit-order-page.ts";
import type { OrderLoad, OrderView } from "../../../../server/site-audits.ts";
import { siteAuditHead } from "../../../../pages/site-audit-head.ts";
import { notFoundHead } from "../../../../shell/head.ts";
import { PageFooter } from "../../../../shell/page-layout.tsx";

/**
 * The time between two looks at the state of a live order. A page step
 * of the crawl takes seconds, so a shorter time shows nothing new.
 */
const POLL_MS = 5_000;

/**
 * The progressive part of the page: while the order is live, the page asks
 * for its state each 5 seconds and reloads its data on a change. The status
 * line is a live region; when the order leaves a live state, the focus
 * moves to it, so a keyboard or screen reader user hears the result.
 * A look that fails changes nothing: the next one is 5 seconds later.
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
      void loadAuditOrder({ data: { id: view.id, reports: false } })
        .then(async (next) =>
          next.kind === "view" && progressKey(next.view) !== known
            ? router.invalidate()
            : undefined,
        )
        .catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [view, router]);
  return statusRef;
};

/** The loader data of a shown page. A 404 has no `load`. */
const isShown = <A extends object>(
  loaded: A | undefined,
): loaded is Extract<A, { readonly load: OrderLoad }> => loaded !== undefined && "load" in loaded;

/** The last view of this order while the page follows it. After a failed load it is still right. */
const followedView = (last: OrderView | null, id: string): OrderView | null =>
  last !== null && last.id === id && last.live ? last : null;

/** The view for a load, or `followed` when the load failed. */
const viewOf = (load: OrderLoad | null, followed: OrderView | null): OrderView | null => {
  if (load === null || load.kind === "missing") {
    return null;
  }
  return load.kind === "view" ? load.view : followed;
};

/**
 * The view to show. While the page follows a live order, one failed load keeps the last view of
 * that order, so the page goes on and loads the new state at its next look.
 */
const useOrderView = (load: OrderLoad | null, id: string): OrderView | null => {
  const [last, setLast] = useState<OrderView | null>(null);
  const view = viewOf(load, followedView(last, id));
  if (view !== last) {
    setLast(view);
  }
  return view;
};

/** Port of `SiteAuditLive` with an order: the private order page. */
const OrderPage = (): ReactElement | null => {
  const loaded = Route.useLoaderData();
  const { id } = Route.useParams();
  const load = isShown(loaded) ? loaded.load : null;
  const view = useOrderView(load, id);
  if (view !== null) {
    return <Order view={view} />;
  }
  return load === null ? null : <Unavailable id={id} />;
};

/** The heading of an order without a report. A report has its own header. */
const AuditHeading = (): ReactElement => (
  <h1
    id="audit-heading"
    className="pt-5 font-display text-[32px] leading-9 font-extrabold tracking-[-0.035em] text-base-content sm:pt-14 sm:text-[60px] sm:leading-[1.02] sm:tracking-[-0.025em]"
  >
    {m.web_site_readiness_audit_3fc9d30f()}
  </h1>
);

/** The page of an order that did not load. */
const Unavailable = ({ id }: { readonly id: string }): ReactElement => {
  const context = Route.useRouteContext();
  return (
    <PageWash tone="page">
      <section
        className="content-product space-y-5 px-5 pb-12 sm:space-y-8 sm:px-6 sm:pb-16"
        aria-labelledby="audit-heading"
      >
        <AuditHeading />
        <OrderUnavailable href={`/${context.locale}/audits/${encodeURIComponent(id)}`} />
      </section>
      <PageFooter context={context} />
    </PageWash>
  );
};

const Order = ({ view }: { readonly view: OrderView }): ReactElement => {
  const context = Route.useRouteContext();
  const { notice } = Route.useSearch();
  const statusRef = useOrderProgress(view);
  const base = `/${context.locale}/audits/${view.id}`;
  const order = <OrderCard view={view} base={base} locale={context.locale} statusRef={statusRef} />;
  return (
    <PageWash tone="page">
      <section
        className="content-product space-y-5 px-5 pb-12 sm:space-y-8 sm:px-6 sm:pb-16"
        aria-labelledby="audit-heading"
      >
        {view.report === null ? (
          <>
            <AuditHeading />
            <NoticeFlash page="order" notice={notice} />
            {order}
          </>
        ) : (
          <>
            <ReportHeader
              view={view}
              report={view.report}
              base={base}
              headingId="audit-heading"
              statusRef={statusRef}
            />
            <NoticeFlash page="order" notice={notice} />
            {view.state !== "completed" && order}
            <ReportSection view={view} report={view.report} base={base} />
          </>
        )}
      </section>
      <PageFooter context={context} />
    </PageWash>
  );
};

export const Route = createFileRoute("/$locale/audits/$id/")({
  validateSearch: noticeSearch,
  loader: async ({ params }) => {
    const load = await loadAuditOrder({ data: { id: params.id, reports: true } });
    return load.kind === "missing" ? notFound() : { load };
  },
  head: ({ match, loaderData }) =>
    loaderData === undefined ? notFoundHead(match) : siteAuditHead(match),
  component: OrderPage,
});
