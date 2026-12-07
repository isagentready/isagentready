import { m } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { FormInput } from "@isagentready/ui/forms/form-input";
import { FormSelect } from "@isagentready/ui/forms/form-select";
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { type ReactElement, useState } from "react";
import {
  CheckoutUnavailable,
  NoticeFlash,
  noticeOf,
  type Notice,
  planLabel,
  price,
} from "../../../pages/site-audit.tsx";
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

const PlanDetails = ({
  plan,
  selected,
}: {
  readonly plan: Plan;
  readonly selected: boolean;
}): ReactElement => (
  <>
    <div className="flex items-start justify-between gap-3">
      <h2 className="text-card-title">
        {m.default_up_to_pages_pages_85f7eb92({ pages: String(plan.maxPages) })}
      </h2>
      {selected && (
        <span className="ph-check-circle-fill size-5 shrink-0 text-primary" aria-hidden="true" />
      )}
    </div>
    <p className="mt-3 font-display text-4xl font-bold tabular-nums">
      {price(plan.amountCents)}{" "}
      <span className="font-sans text-sm font-normal text-base-content/75">
        {m.default_one_off_38198bb9()}
      </span>
    </p>
    <p className="mt-3 flex items-start gap-2 text-sm leading-relaxed text-base-content/80">
      <span className="ph-check-bold mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <span>{m.default_includes_one_full_recheck_within_14_e0019399()}</span>
    </p>
  </>
);

const PlanCard = ({
  plan,
  selected,
  disabled,
  onSelect,
}: {
  readonly plan: Plan;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onSelect: (planId: string) => void;
}): ReactElement => (
  <Card
    surface="default"
    className={
      selected ? "border-primary/50 ring-1 ring-primary/30 transition-colors" : "transition-colors"
    }
  >
    {disabled ? (
      <div className="block w-full text-left">
        <PlanDetails plan={plan} selected={false} />
      </div>
    ) : (
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(plan.id)}
        className="block w-full cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring"
      >
        <PlanDetails plan={plan} selected={selected} />
      </button>
    )}
  </Card>
);

const CheckoutCard = ({
  locale,
  plans,
  defaultPlan,
  disabled,
  onSelectPlan,
}: {
  readonly locale: string;
  readonly plans: ReadonlyArray<Plan>;
  readonly defaultPlan: string;
  readonly disabled: boolean;
  readonly onSelectPlan: (planId: string) => void;
}): ReactElement => {
  if (disabled) {
    return (
      <Card surface="elevated" className="order-first lg:order-none">
        <h2 className="text-card-title mb-4">{m.default_audit_your_website_ba054e58()}</h2>
        <CheckoutUnavailable />
        <div className="mt-6">
          <Button
            href={`/${locale}/`}
            variant="primary"
            size="lg"
            shape="pill"
            fullWidth
            trailingIcon="ph-arrow-right"
          >
            {m.default_free_homepage_scan_8eae7414()}
          </Button>
        </div>
      </Card>
    );
  }
  return (
    <Card surface="elevated" className="order-first lg:order-none">
      <h2 className="text-card-title mb-4">{m.default_audit_your_website_ba054e58()}</h2>
      <form
        id="audit-checkout"
        action={`/${locale}/audits/checkout`}
        method="post"
        className="space-y-5"
      >
        <FormInput
          id="audit_url"
          name="audit[url]"
          type="url"
          label={m.default_website_url_bd3a3811()}
          placeholder="https://example.com"
          helperText={m.default_use_a_canonical_public_html_page_9b3bf14c()}
          required
        />
        <FormSelect
          id="audit_plan"
          name="audit[plan]"
          label={m.default_page_limit_b40dfaab()}
          value={defaultPlan}
          onChange={(event) => onSelectPlan(event.currentTarget.value)}
          options={plans.map((plan) => [planLabel(plan), plan.id] as const)}
        />
        <Button type="submit" variant="primary" size="lg" fullWidth>
          {m.default_continue_to_secure_checkout_96c5f0f0()}
        </Button>
      </form>
      <p className="mt-4 text-sm text-base-content/70">
        {m.default_keep_this_browser_session_to_access_ee41e71d()}
      </p>
      <TextLink
        className="mt-4"
        variant="primary"
        trailingIcon="ph-arrow-right"
        href={`/${locale}/`}
      >
        {m.default_free_homepage_scan_8eae7414()}
      </TextLink>
    </Card>
  );
};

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
        className="content-product px-4 sm:px-6 py-12 sm:py-20"
        aria-labelledby="audit-heading"
      >
        <h1 id="audit-heading" className="text-editorial-heading text-4xl sm:text-5xl mt-3">
          {m.web_site_readiness_audit_3fc9d30f()}
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-base-content/80">
          {m.default_check_multiple_pages_of_your_website_1b7d7822()}
        </p>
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
