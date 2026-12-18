import { m } from "@isagentready/i18n";
import { FaviconPreview, useFaviconPreview } from "@isagentready/ui/forms/favicon-preview";
import type { CompareSelect } from "@isagentready/rankings-page/compare-model";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import type { PageContext } from "../../shell/context.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { PAGE_WASH } from "../page-wash.ts";
import { Title } from "../rankings/frame.tsx";
import { cx } from "../scan/cx.ts";
import { FOCUS, SubmitButton } from "./parts.tsx";

type SiteField = {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly error: string | null;
};

const hasError = (field: SiteField): boolean => field.error !== null && field.error !== "";

/** The attributes that tell a screen reader about the error of a field. */
const errorAttributes = (
  field: SiteField,
): { readonly "aria-invalid"?: "true"; readonly "aria-describedby"?: string } =>
  hasError(field) ? { "aria-invalid": "true", "aria-describedby": `${field.id}-error` } : {};

const fieldFrames = {
  valid: [
    "border-[var(--field-border)] focus-within:border-primary",
    "focus-within:shadow-[inset_0_0_0_1px_var(--color-primary),0_0_0_3px_oklch(from_var(--color-primary)_l_c_h/0.2)]",
  ].join(" "),
  invalid: [
    "border-error shadow-[inset_0_0_0_1px_var(--color-error)]",
    "focus-within:shadow-[inset_0_0_0_1px_var(--color-error),0_0_0_3px_oklch(from_var(--color-error)_l_c_h/0.2)]",
  ].join(" "),
} as const;

const FieldError = ({ field }: { readonly field: SiteField }): ReactElement => (
  <p
    id={`${field.id}-error`}
    role="alert"
    className="mt-2 px-1 text-[13px] leading-[19px] text-score-low-text"
  >
    {field.error}
  </p>
);

/** The two looks of a field: with its label above the value, or with a globe before it. */
const looks = {
  labelled: {
    frame: "flex-col justify-center gap-1 px-3",
    label: "font-mono text-[10px] uppercase leading-3 tracking-[0.08em]",
    input: "",
  },
  plain: {
    frame: "items-center gap-[10px] px-[14px]",
    label: "sr-only",
    input: "font-medium",
  },
} as const;

/** The site of a side. An empty form shows the label in the field; a result shows a globe. */
const DomainField = ({
  field,
  labelled,
}: {
  readonly field: SiteField;
  readonly labelled: boolean;
}): ReactElement => {
  const invalid = hasError(field);
  const look = looks[labelled ? "labelled" : "plain"];
  const ref = useFaviconPreview<HTMLLabelElement>();
  return (
    <div className="min-w-0 lg:flex-[0_1_380px]">
      <label
        ref={ref}
        className={cx(
          "flex h-[54px] cursor-text rounded-[12px] border bg-white dark:bg-base-300 lg:h-[52px]",
          look.frame,
          fieldFrames[invalid ? "invalid" : "valid"],
        )}
      >
        {!labelled && <FaviconPreview className="size-[17px]" />}
        <span className={cx(look.label, invalid ? "text-score-low-text" : "text-muted")}>
          {field.label}
        </span>
        <input
          type="text"
          id={field.id}
          name={field.name}
          defaultValue={field.value}
          placeholder={field.placeholder}
          inputMode="url"
          data-url-input=""
          {...errorAttributes(field)}
          className={cx(
            "w-full min-w-0 bg-transparent text-base leading-5 text-base-content outline-none placeholder:text-muted lg:text-[15px]",
            look.input,
          )}
          maxLength={2048}
          required
        />
      </label>
      {invalid && <FieldError field={field} />}
    </div>
  );
};

/** The two sites of a comparison. It is a GET form, so it works without JavaScript. */
export const DomainForm = ({
  locale,
  a,
  b,
  errorA = null,
  errorB = null,
  labelled = false,
  swapHref,
}: {
  readonly locale: string;
  readonly a: string;
  readonly b: string;
  readonly errorA?: string | null | undefined;
  readonly errorB?: string | null | undefined;
  readonly labelled?: boolean | undefined;
  /** The same form with the sites in the other order, or `null` without a site. */
  readonly swapHref: string | null;
}): ReactElement => (
  <form
    id="compare-form"
    method="get"
    action={`/${locale}/compare`}
    noValidate
    className="flex w-full flex-col gap-3 rounded-[22px] border border-border bg-base-200/85 p-3 shadow-[0_20px_40px_-28px_#16181f26] lg:flex-row lg:items-start lg:pr-[18px]"
  >
    <DomainField
      labelled={labelled}
      field={{
        id: "compare-domain-a",
        name: "domain_a",
        label: m.default_website_a_206532f3(),
        placeholder: m.default_e_g_google_com_563a80f3(),
        value: a,
        error: errorA,
      }}
    />
    <span
      className="mx-auto flex size-11 shrink-0 items-center justify-center rounded-full bg-ink font-display text-[13px] font-extrabold leading-none tracking-[0.02em] text-ink-content dark:bg-base-content dark:text-base-100 max-lg:hidden lg:mx-0 lg:mt-1"
      aria-hidden="true"
    >
      {m.default_vs_67545be4()}
    </span>
    <DomainField
      labelled={labelled}
      field={{
        id: "compare-domain-b",
        name: "domain_b",
        label: m.default_website_b_21653486(),
        placeholder: m.default_e_g_apple_com_55fb8f42(),
        value: b,
        error: errorB,
      }}
    />
    <div className="flex flex-col gap-1 lg:mt-0.5 lg:grow lg:flex-row lg:items-center lg:gap-3">
      <SubmitButton arrow>{m.default_compare_d78c5032()}</SubmitButton>
      {swapHref !== null && (
        <Link
          href={swapHref}
          aria-label={m.default_swap_domains_428130b1()}
          className={cx(
            "flex h-11 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold leading-[18px] text-base-content underline underline-offset-[3px] lg:ml-auto",
            FOCUS,
          )}
        >
          <span className="ph-arrows-left-right-bold size-[13px]" aria-hidden="true" />
          {m.web_swap_20068344()}
        </Link>
      )}
    </div>
  </form>
);

const swapFormHref = (locale: string, a: string, b: string): string | null => {
  const swapped = [["domain_a", b] as const, ["domain_b", a] as const].filter(
    ([, value]) => value !== "",
  );
  return swapped.length === 0
    ? null
    : `/${locale}/compare?${new URLSearchParams(swapped.map(([name, value]) => [name, value])).toString()}`;
};

/** The start of a comparison: the title and the form. */
export const CompareStart = ({
  context,
  view,
}: {
  readonly context: PageContext;
  readonly view: CompareSelect;
}): ReactElement => {
  const { locale } = context;
  return (
    <>
      <div className={PAGE_WASH}>
        <section className="content-product px-5 pb-2 pt-7 sm:px-6 lg:pt-[86px]">
          <Title>{m.default_compare_measured_web_signals_86132bad()}</Title>
          <p className="mt-3 max-w-[820px] text-base leading-[1.55] text-muted lg:mt-[22px] lg:text-lg">
            {m.web_compare_scores_categories_and_profiles_for_15489753()}
          </p>
          <div className="mt-7 lg:mt-9">
            <DomainForm
              labelled
              locale={locale}
              a={view.domainA}
              b={view.domainB}
              errorA={view.errorA}
              errorB={view.errorB}
              swapHref={swapFormHref(locale, view.domainA, view.domainB)}
            />
          </div>
          <p id="compare-stages" className="mt-5 text-sm leading-[21px] text-muted">
            {m.default_we_compare_how_well_agents_can_57d518f9()}{" "}
            <Link
              href={`/${locale}/methodology`}
              className={cx(
                "rounded font-semibold text-primary underline underline-offset-[3px]",
                FOCUS,
              )}
            >
              {m.default_read_the_methodology_29720e1f()}
            </Link>
          </p>
        </section>
      </div>
      <PageFooter context={context} />
    </>
  );
};
