/**
 * The report request form: a port of `IsagentreadyWeb.LeadFormComponent`. The form posts to the
 * scan page without JavaScript (the server renders the outcome); with JavaScript it calls the
 * server function and shows the outcome in place.
 */
import { m } from "@isagentready/i18n";
import type { LeadFieldError, ReportRequestOutcome } from "@isagentready/scan-page/model";
import { Button } from "@isagentready/ui/core/button";
import { CtaCard } from "@isagentready/ui/features/cta-card";
import { FormInput } from "@isagentready/ui/forms/form-input";
import { useState, type FormEvent, type ReactElement } from "react";
import { leadFieldError } from "./copy.ts";
import { submitReportRequest } from "./server-functions.ts";

/** The state of the form: empty, or the outcome of the last request. */
export type LeadFormState =
  | {
      readonly kind: "form";
      readonly email: string;
      readonly companyName: string;
      readonly errors: ReadonlyArray<LeadFieldError>;
      readonly deliveryError: boolean;
    }
  | { readonly kind: "submitted" }
  | { readonly kind: "rate-limited" };

const emptyLeadForm: LeadFormState = {
  kind: "form",
  email: "",
  companyName: "",
  errors: [],
  deliveryError: false,
};

/** The state that an outcome gives. A failed call is a delivery error, as in Phoenix. */
export const leadStateOf = (
  outcome: ReportRequestOutcome | null,
  email: string,
  companyName: string,
): LeadFormState => {
  if (outcome === null) {
    return { kind: "form", email, companyName, errors: [], deliveryError: true };
  }
  switch (outcome.status) {
    case "verification_sent":
      return { kind: "submitted" };
    case "rate_limited":
      return { kind: "rate-limited" };
    case "invalid":
      return { kind: "form", email, companyName, errors: outcome.errors, deliveryError: false };
    case "not_found":
    case "delivery_failed":
      return { kind: "form", email, companyName, errors: [], deliveryError: true };
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

const errorOf = (
  errors: ReadonlyArray<LeadFieldError>,
  field: LeadFieldError["field"],
): string | undefined => {
  const found = errors.find((error) => error.field === field);
  return found === undefined ? undefined : leadFieldError(found);
};

const formValue = (form: HTMLFormElement, name: string): string => {
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value : "";
};

const RateLimited = (): ReactElement => (
  <div id="lead-form" role="alert" aria-live="assertive">
    <CtaCard
      editorial
      badgeIcon="ph-clock-bold"
      badgeText={m.web_rate_limited_6b912ee7()}
      title={m.default_too_many_requests_2c627094()}
      description={m.default_you_ve_submitted_too_many_requests_70e0562f()}
      headingLevel="h3"
      action={
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="inline-flex items-center justify-center size-16 rounded-full bg-warning/10">
            <span className="ph-clock-bold size-8 text-warning" />
          </span>
        </div>
      }
    />
  </div>
);

const Submitted = (): ReactElement => (
  <div id="lead-form" role="status" aria-live="polite">
    <CtaCard
      editorial
      badgeIcon="ph-envelope-simple-bold"
      badgeText={m.web_email_sent_45c23f45()}
      title={m.default_check_your_inbox_313f48bc()}
      description={m.default_we_ve_sent_you_a_verification_f30aad7f()}
      headingLevel="h3"
      action={
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="inline-flex items-center justify-center size-16 rounded-full bg-success/10">
            <span className="ph-envelope-simple-bold size-8 text-success" />
          </span>
          <div className="inline-flex items-center gap-2 rounded-full bg-primary/8 px-3.5 py-1.5">
            <span className="ph-clock-bold size-3.5 text-primary" />
            <span className="text-xs font-medium text-primary">
              {m.default_usually_takes_less_than_a_minute_f5d66cc1()}
            </span>
          </div>
        </div>
      }
    />
  </div>
);

const Feature = ({ children }: { readonly children: string }): ReactElement => (
  <li className="flex items-center gap-3 text-sm">
    <span className="ph-check-circle-fill size-5 text-primary shrink-0" />
    <span>{children}</span>
  </li>
);

type LeadFormProps = {
  readonly scanId: string;
  readonly domain: string;
  readonly locale: string;
  readonly site: string;
  /** The outcome of a form post without JavaScript. */
  readonly initial?: LeadFormState | undefined;
};

export const LeadForm = ({
  scanId,
  domain,
  locale,
  site,
  initial,
}: LeadFormProps): ReactElement => {
  const [state, setState] = useState<LeadFormState>(initial ?? emptyLeadForm);
  const [pending, setPending] = useState(false);
  if (state.kind === "submitted") {
    return <Submitted />;
  }
  if (state.kind === "rate-limited") {
    return <RateLimited />;
  }
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const email = formValue(event.currentTarget, "lead[email]");
    const companyName = formValue(event.currentTarget, "lead[company_name]");
    setPending(true);
    const result = await submitReportRequest({
      data: { scanId, domain, email, companyName, locale, site },
    }).catch(() => null);
    setPending(false);
    setState(leadStateOf(result !== null && result.ok ? result.data : null, email, companyName));
  };
  return (
    <div id="lead-form">
      <CtaCard
        editorial
        badgeIcon="ph-file-pdf-bold"
        badgeText={m.web_free_pdf_report_92963b3f()}
        title={m.default_get_your_detailed_report_531e97ce()}
        description={m.default_receive_a_personalized_report_with_actionable_03de2efd()}
        headingLevel="h3"
        features={
          <ul className="space-y-3">
            <Feature>{m.default_detailed_score_breakdown_per_category_26c7a22f()}</Feature>
            <Feature>{m.default_prioritized_improvement_recommendations_6c05bf12()}</Feature>
            <Feature>{m.default_step_by_step_implementation_guide_d06267e0()}</Feature>
          </ul>
        }
        action={
          <>
            {state.deliveryError && (
              <p className="mb-4 text-sm text-error" role="alert">
                {m.default_could_not_send_the_verification_email_1e4e83ba()}
              </p>
            )}
            <form
              method="post"
              noValidate
              className="space-y-4"
              onSubmit={(event) => {
                void submit(event);
              }}
            >
              <input type="hidden" name="intent" value="report" />
              <input type="hidden" name="scan_id" value={scanId} />
              <FormInput
                id="lead_email"
                name="lead[email]"
                type="email"
                autoComplete="email"
                value={state.email}
                label={m.default_email_ed762691()}
                helperText={m.default_we_ll_use_this_address_to_1f0a44a6()}
                placeholder={m.default_you_company_com_310077ea()}
                required
                error={errorOf(state.errors, "email")}
              />
              <FormInput
                id="lead_company_name"
                name="lead[company_name]"
                autoComplete="organization"
                value={state.companyName}
                label={m.default_company_name_37bc515d()}
                placeholder={m.default_optional_4aa55283()}
                error={errorOf(state.errors, "company_name")}
              />
              <Button
                type="submit"
                variant="primary"
                className="min-h-11 w-full"
                icon="ph-file-pdf-bold"
                disabled={pending}
                aria-busy={pending ? "true" : undefined}
              >
                {pending ? m.default_requesting_report_592b7724() : m.web_request_report_4eee1fe6()}
              </Button>
            </form>
          </>
        }
      />
    </div>
  );
};
