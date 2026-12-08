/**
 * The cards of the audit acquisition page: the plans of the offer and the checkout form. The
 * route `/:locale/audits` loads the offer and renders these cards.
 */
import { m } from "@isagentready/i18n";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { FormInput } from "@isagentready/ui/forms/form-input";
import { FormSelect } from "@isagentready/ui/forms/form-select";
import type { ReactElement } from "react";
import type { Plan } from "../server/site-audits.ts";
import { CheckoutUnavailable, planLabel, price } from "./site-audit.tsx";

const PlanDetails = ({
  plan,
  selected,
}: {
  readonly plan: Plan;
  readonly selected: boolean;
}): ReactElement => (
  <>
    <div className="flex items-start justify-between gap-3">
      <DisplayHeading level="h2" size="xs" editorial>
        {m.default_up_to_pages_pages_85f7eb92({ pages: String(plan.maxPages) })}
      </DisplayHeading>
      {selected && (
        <span className="ph-check-circle-fill size-5 shrink-0 text-primary" aria-hidden="true" />
      )}
    </div>
    <p className="mt-3 text-score text-4xl">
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

/** One plan of the audit offer. A click selects the plan. */
export const PlanCard = ({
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

/** The checkout form, or the notice when checkout is paused. */
export const CheckoutCard = ({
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
        <DisplayHeading level="h2" size="xs" editorial className="mb-4">
          {m.default_audit_your_website_ba054e58()}
        </DisplayHeading>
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
      <DisplayHeading level="h2" size="xs" editorial className="mb-4">
        {m.default_audit_your_website_ba054e58()}
      </DisplayHeading>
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
