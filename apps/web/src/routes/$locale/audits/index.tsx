import { m } from "@isagentready/i18n";
import { PageHeader } from "@isagentready/ui/core/header";
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { type ReactElement, useState } from "react";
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
      <section
        className="content-product px-4 sm:px-6 pb-12 sm:pb-20"
        aria-labelledby="audit-heading"
      >
        <PageHeader
          id="audit-heading"
          lead={m.default_check_multiple_pages_of_your_website_1b7d7822()}
        >
          {m.web_site_readiness_audit_3fc9d30f()}
        </PageHeader>
        <NoticeFlash notice={notice ?? null} />
        <div className="mt-10 grid gap-8 lg:grid-cols-2 lg:items-start">
          <div className="space-y-4">
            {offer.plans.map((plan) => (
              <PlanCard
                key={plan.id}
                plan={plan}
                selected={!disabled && selectedPlan === plan.id}
                disabled={disabled}
                onSelect={choosePlan}
              />
            ))}
            <p className="text-sm leading-relaxed text-base-content/70">
              {m.default_public_pages_on_the_same_website_00a37069()}
            </p>
          </div>
          <CheckoutCard
            locale={locale}
            plans={offer.plans}
            defaultPlan={defaultPlan}
            disabled={disabled}
            onSelectPlan={setSelectedPlan}
          />
        </div>
      </section>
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
