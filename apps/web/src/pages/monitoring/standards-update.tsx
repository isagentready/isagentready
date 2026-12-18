/** The result of an update of the readiness guidance, inside the status card. */
import { m } from "@isagentready/i18n";
import type { Projection } from "@isagentready/monitoring-page/model";
import type { ReactElement } from "react";
import { displayValue } from "./display.ts";
import { type PillTone, StatusPill } from "./parts.tsx";
import type { Locale } from "./paths.ts";
import { bodyText, sideTitle, type SiteProps, smallText } from "./site-parts.tsx";

type Update = NonNullable<Projection["standardsUpdate"]>;

const updateCopy = (
  update: Update,
  locale: Locale,
): {
  readonly tone: PillTone;
  readonly heading: string;
  readonly outcome: string;
  readonly intro: string | null;
  readonly boundary: string;
} => {
  if (update.actionRequired) {
    return {
      tone: "mid",
      heading: m.monitoring_what_changed_af5f6201({}, { locale }),
      outcome: m.monitoring_needs_attention_de24207a({}, { locale }),
      intro: null,
      boundary: m.monitoring_this_does_not_mean_your_site_fffb1390({}, { locale }),
    };
  }
  const count = update.practices.length;
  if (count === 0) {
    return {
      tone: "high",
      heading: m.monitoring_guidance_updated_67b133aa({}, { locale }),
      outcome: m.monitoring_no_action_df775f32({}, { locale }),
      intro: m.monitoring_the_readiness_guidance_changed_nothing_new_c2b34851({}, { locale }),
      boundary: m.monitoring_we_will_keep_tracking_new_techniques_42708557({}, { locale }),
    };
  }
  return {
    tone: "high",
    heading: m.monitoring_your_site_is_already_up_to_fa28113d({}, { locale }),
    outcome: m.monitoring_already_covered_a9a626bf({}, { locale }),
    intro: m.monitoring_your_site_already_follows_the_practices_231864f4(
      { practices_count: String(count) },
      { locale },
    ),
    boundary: m.monitoring_no_action_is_needed_now_we_7cfd7bc1({}, { locale }),
  };
};

const PracticeList = ({
  practices,
  locale,
}: {
  readonly practices: Update["practices"];
  readonly locale: Locale;
}): ReactElement => (
  <ul>
    {practices.slice(0, 100).map((practice) => {
      const covered = practice.status === "pass";
      return (
        <li
          key={`${practice.name}-${practice.status}`}
          className="flex min-w-0 items-center justify-between gap-3 border-t border-border py-3 text-sm leading-5"
        >
          <span className="min-w-0 font-semibold wrap-anywhere">{displayValue(practice.name)}</span>
          <StatusPill tone={covered ? "high" : "mid"} plain>
            {covered
              ? m.monitoring_covered_3633b56b({}, { locale })
              : m.monitoring_review_08715d6b({}, { locale })}
          </StatusPill>
        </li>
      );
    })}
  </ul>
);

export const StandardsUpdate = ({ view, locale }: SiteProps): ReactElement | null => {
  const update = view.projection.standardsUpdate;
  if (update === null || view.projection.displayState !== "methodology_changed") {
    return null;
  }
  const copy = updateCopy(update, locale);
  return (
    <section
      id="monitoring-standards-update"
      data-action-required={String(update.actionRequired)}
      aria-labelledby="monitoring-standards-update-heading"
      className="mt-5 flex min-w-0 flex-col gap-3 rounded-[16px] border border-border bg-base-100 p-4 sm:p-5"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id="monitoring-standards-update-heading" className={sideTitle}>
          {copy.heading}
        </h3>
        <StatusPill tone={copy.tone} plain>
          {copy.outcome}
        </StatusPill>
      </div>
      {copy.intro !== null && <p className={bodyText}>{copy.intro}</p>}
      {update.practices.length > 0 && <PracticeList practices={update.practices} locale={locale} />}
      <p className={smallText}>{copy.boundary}</p>
    </section>
  );
};
