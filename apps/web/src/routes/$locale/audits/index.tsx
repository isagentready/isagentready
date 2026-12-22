import { m } from "@isagentready/i18n";
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { type ReactElement, useState } from "react";
import { PageWash } from "../../../pages/monitoring/parts.tsx";
import { CheckoutCard, PlanCard } from "../../../pages/site-audit-acquisition.tsx";
import { NoticeFlash, noticeOf, type Notice } from "../../../pages/site-audit.tsx";
import { workerEnv } from "../../../server/env.ts";
import { internalApi } from "../../../server/internal-api.ts";
import { loadOffer, type Offer, type Plan } from "../../../server/site-audits.ts";
import { siteAuditHead } from "../../../pages/site-audit-head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";

/** Without the API, the page shows checkout as unavailable, as Phoenix does without payment setup. */
const unavailable: Offer = { available: false, plans: [] };

const loadAcquisition = createServerFn({ method: "GET" }).handler(async (): Promise<Offer> => {
  const offer = await loadOffer(internalApi(workerEnv()));
  return offer.ok ? offer.data : unavailable;
});

const defaultPlanOf = (plans: ReadonlyArray<Plan>): string =>
  plans.some((plan) => plan.id === "standard") ? "standard" : (plans[0]?.id ?? "standard");

/** Port of `SiteAuditLive` without an order: the acquisition page. */
const Acquisition = (): ReactElement => {
  const context = Route.useRouteContext();
  const offer = Route.useLoaderData();
  const { notice } = Route.useSearch();
  const { locale } = context;
  const disabled = !offer.available;
  const defaultPlan = defaultPlanOf(offer.plans);
  const [selectedPlan, setSelectedPlan] = useState(defaultPlan);
  const choosePlan = (planId: string): void => {
    setSelectedPlan(planId);
    const select = document.getElementById("audit_plan");
    if (select instanceof HTMLSelectElement) {
      select.value = planId;
    }
  };
  return (
    <>
      <PageWash tone="page">
        <section
          className="content-product px-5 pb-12 font-body text-base-content sm:px-6 lg:pb-16"
          aria-labelledby="audit-heading"
        >
          <NoticeFlash
            notice={notice ?? null}
            className="max-sm:pt-5 sm:relative sm:top-5 lg:top-10"
          />
          <div className="grid gap-6 pt-5 sm:pt-12 lg:grid-cols-[minmax(0,1fr)_480px] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-5 lg:pt-[88px]">
            <div className="flex flex-col gap-2 sm:gap-5">
              <h1
                id="audit-heading"
                className="font-display text-[32px] leading-9 font-extrabold tracking-[-0.035em] text-balance sm:text-5xl sm:leading-none xl:text-[64px]"
              >
                {m.web_site_readiness_audit_3fc9d30f()}
              </h1>
              <p className="text-sm leading-[21px] text-muted sm:text-lg sm:leading-[29px] sm:text-base-content">
                {m.default_check_multiple_pages_of_your_website_1b7d7822()}
              </p>
            </div>
            <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
              <CheckoutCard
                locale={locale}
                plans={offer.plans}
                defaultPlan={defaultPlan}
                disabled={disabled}
                onSelectPlan={setSelectedPlan}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-3 max-sm:-mt-1 sm:gap-5">
              {offer.plans.length > 0 && (
                <div className="flex flex-col gap-3 sm:mt-2 sm:flex-row">
                  {offer.plans.map((plan) => (
                    <PlanCard
                      key={plan.id}
                      plan={plan}
                      selected={!disabled && selectedPlan === plan.id}
                      disabled={disabled}
                      onSelect={choosePlan}
                    />
                  ))}
                </div>
              )}
              <p className="text-[15px] leading-6 max-sm:hidden">
                {m.default_includes_one_full_recheck_within_14_e0019399()}
              </p>
              <p className="text-[13px] leading-5 text-muted max-sm:px-0.5 sm:text-sm sm:leading-[22px]">
                {m.default_public_pages_on_the_same_website_00a37069()}
              </p>
            </div>
          </div>
        </section>
      </PageWash>
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/audits/")({
  // A missing notice stays out of the search, so `/:locale/audits` keeps its URL.
  validateSearch: (search: Record<string, unknown>): { readonly notice?: Notice } => {
    const notice = noticeOf(search["notice"]);
    return notice === null ? {} : { notice };
  },
  loader: () => loadAcquisition(),
  head: ({ match }) => siteAuditHead(match),
  component: Acquisition,
});
