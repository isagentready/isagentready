/**
 * The sections of the audit acquisition page: the plans of the offer and the checkout form. The
 * route `/:locale/audits` loads the offer and renders these sections.
 */
import { m } from "@isagentready/i18n";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import type { Plan } from "../server/site-audits.ts";
import { ActionButton, fieldSurface, inlineLinkClass } from "./monitoring/parts.tsx";
import { CheckoutUnavailable, planLabel, price } from "./site-audit.tsx";

/** From the `sm` width, the larger plan is the dark tile of the offer. */
const isFeaturedPlan = (plan: Plan): boolean => plan.id === "large" || plan.maxPages >= 500;

const tiles = {
  plain: {
    tile: "border-border",
    selected: "border-primary shadow-[0_0_0_1px_var(--color-primary),0_0_0_4px_#08695b26]",
    idle: "hover:border-primary/40",
    muted: "sm:text-muted",
    price: "",
    check: "text-primary",
  },
  featured: {
    tile: "border-border sm:border-transparent sm:bg-ink sm:text-ink-content",
    selected:
      "border-primary shadow-[0_0_0_1px_var(--color-primary),0_0_0_4px_#08695b26] sm:border-score-high sm:shadow-[0_0_0_1px_var(--color-score-high),0_0_0_4px_#08695b40]",
    idle: "hover:border-primary/40",
    muted: "sm:text-[#a3aab9]",
    price: "sm:text-score-high",
    check: "text-primary sm:text-score-high",
  },
} as const;

type Tile = (typeof tiles)[keyof typeof tiles];

const PlanDetails = ({
  plan,
  selected,
  tile,
}: {
  readonly plan: Plan;
  readonly selected: boolean;
  readonly tile: Tile;
}): ReactElement => (
  <>
    <span className="flex items-center justify-between gap-3">
      <span
        className={`max-sm:font-display max-sm:text-lg max-sm:leading-[22px] max-sm:font-extrabold max-sm:tracking-[-0.01em] sm:font-body sm:text-sm sm:leading-[18px] ${tile.muted}`}
      >
        {m.default_up_to_pages_pages_85f7eb92({ pages: String(plan.maxPages) })}
      </span>
      {selected && (
        <span
          className={`ph-check-circle-fill size-5 shrink-0 sm:size-[18px] ${tile.check}`}
          aria-hidden="true"
        />
      )}
    </span>
    <span className="flex items-baseline gap-1.5">
      <span
        className={`font-display text-4xl leading-10 font-extrabold tracking-[-0.03em] sm:text-[40px] sm:leading-[48px] ${tile.price}`}
      >
        {price(plan.amountCents)}
      </span>
      <span className={`text-sm leading-[18px] text-base-content/85 ${tile.muted}`}>
        {m.default_one_off_38198bb9()}
      </span>
    </span>
    <span className="flex items-start gap-2 text-[13px] leading-[19px] text-base-content/85 sm:hidden">
      <span className="ph-check-bold mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <span>{m.default_includes_one_full_recheck_within_14_e0019399()}</span>
    </span>
  </>
);

const tileClass =
  "flex min-w-0 flex-1 flex-col gap-2.5 rounded-[16px] border bg-base-200 p-[18px] text-left font-body text-base-content transition-[border-color,box-shadow] sm:gap-1 sm:px-5";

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
}): ReactElement => {
  const tile = isFeaturedPlan(plan) ? tiles.featured : tiles.plain;
  const tone = `${tile.tile} ${selected ? tile.selected : tile.idle}`;
  return disabled ? (
    <div className={`${tileClass} ${tile.tile}`}>
      <PlanDetails plan={plan} selected={false} tile={tile} />
    </div>
  ) : (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(plan.id)}
      className={`${tileClass} ${tone} cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring`}
    >
      <PlanDetails plan={plan} selected={selected} tile={tile} />
    </button>
  );
};

const fieldClass = `h-[46px] w-full rounded-[12px] border border-[var(--field-border)] ${fieldSurface} px-[12px] text-base-content transition-[border-color,box-shadow] placeholder:text-muted hover:border-primary/60 focus:border-primary focus:shadow-[0_0_0_1px_var(--color-primary),0_0_0_4px_#08695b2e] focus:outline-none sm:px-4`;

const labelClass = "text-[13px] leading-4 font-semibold sm:text-sm sm:leading-[18px]";

const CheckoutForm = ({
  locale,
  plans,
  defaultPlan,
  onSelectPlan,
}: {
  readonly locale: string;
  readonly plans: ReadonlyArray<Plan>;
  readonly defaultPlan: string;
  readonly onSelectPlan: (planId: string) => void;
}): ReactElement => (
  <form
    id="audit-checkout"
    action={`/${locale}/audits/checkout`}
    method="post"
    className="flex flex-col gap-[18px] sm:gap-5"
  >
    <div className="flex flex-col gap-1.5 sm:gap-2">
      <label htmlFor="audit_url" className={labelClass}>
        {m.default_website_url_bd3a3811()}
      </label>
      <input
        id="audit_url"
        name="audit[url]"
        type="url"
        placeholder="https://example.com"
        aria-describedby="audit_url-helper"
        autoComplete="url"
        required
        className={`${fieldClass} text-base sm:font-mono sm:text-sm`}
      />
      <p
        id="audit_url-helper"
        className="text-xs leading-[17px] text-muted sm:text-[13px] sm:leading-5"
      >
        {m.default_use_a_canonical_public_html_page_9b3bf14c()}
      </p>
    </div>
    <div className="flex flex-col gap-1.5 sm:gap-2">
      <label htmlFor="audit_plan" className={labelClass}>
        {m.default_page_limit_b40dfaab()}
      </label>
      <div className="relative">
        <select
          id="audit_plan"
          name="audit[plan]"
          defaultValue={defaultPlan}
          onChange={(event) => onSelectPlan(event.currentTarget.value)}
          className={`${fieldClass} cursor-pointer appearance-none pr-10 text-base sm:text-[15px]`}
        >
          {plans.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {planLabel(plan)}
            </option>
          ))}
        </select>
        <span
          className="ph-caret-down-bold pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-base-content"
          aria-hidden="true"
        />
      </div>
    </div>
    <ActionButton
      type="submit"
      size="lg"
      shape="field"
      icon="ph-lock-simple-bold max-sm:hidden"
      className="w-full gap-2.5! max-sm:font-semibold!"
    >
      {m.default_continue_to_secure_checkout_96c5f0f0()}
    </ActionButton>
  </form>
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
}): ReactElement => (
  <div className="flex flex-col gap-[18px] rounded-[20px] border border-border bg-white p-5 font-body text-base-content shadow-[0_12px_28px_-16px_#16181f1f] sm:gap-5 sm:bg-base-200 sm:p-8 sm:shadow-[0_30px_60px_-36px_#16181f73] dark:bg-base-200">
    <h2 className="font-display text-[22px] leading-[26px] font-extrabold tracking-[-0.02em] sm:text-2xl sm:leading-[30px]">
      {m.default_audit_your_website_ba054e58()}
    </h2>
    {disabled ? (
      <CheckoutUnavailable locale={locale} />
    ) : (
      <>
        <CheckoutForm
          locale={locale}
          plans={plans}
          defaultPlan={defaultPlan}
          onSelectPlan={onSelectPlan}
        />
        <div className="flex gap-2.5 sm:rounded-[12px] sm:bg-base-300 sm:px-3.5 sm:py-3">
          <span
            className="ph-info-bold mt-0.5 hidden size-4 shrink-0 sm:inline-block"
            aria-hidden="true"
          />
          <p className="text-[13px] leading-[19px] text-muted sm:leading-5 sm:text-base-content">
            {m.default_keep_this_browser_session_to_access_ee41e71d()}
          </p>
        </div>
        <p className="text-sm leading-[18px] sm:text-center">
          <span className="max-sm:hidden">{m.web_just_the_homepage_e5b71ccf()} </span>
          <Link href={`/${locale}/`} className={`${inlineLinkClass} max-sm:font-semibold`}>
            {m.default_free_homepage_scan_8eae7414()}
          </Link>
          <span
            className="ph-arrow-right-bold ml-2 inline-block size-3 align-[-1px] text-primary sm:hidden"
            aria-hidden="true"
          />
        </p>
      </>
    )}
  </div>
);
