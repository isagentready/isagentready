import type { ReactElement } from "react";
import { DisplayHeading } from "../atoms/display-heading.tsx";
import { Card } from "../cards/card.tsx";
import { Button } from "../core/button.tsx";
import { Icon } from "../core/icon.tsx";
import { firstCheckCopy, type MonitoringLocale } from "./copy.ts";
import { LocalTime } from "./local-time.tsx";
import { SetupProgress } from "./setup-progress.tsx";

export type MonitoringFirstCheckPendingProps = {
  readonly locale: MonitoringLocale;
  readonly schedule: "daily" | "weekly";
  readonly nextRunAt: Date;
  /** The path of the starting result. Without it, the page has no result link. */
  readonly resultPath?: string | null | undefined;
};

const label = "text-xs font-bold uppercase tracking-[0.12em] text-base-content/70";

/** Activated monitoring while the first scheduled check is pending. */
export const MonitoringFirstCheckPending = ({
  locale,
  schedule,
  nextRunAt,
  resultPath = null,
}: MonitoringFirstCheckPendingProps): ReactElement => {
  const copy = firstCheckCopy(locale, schedule);
  return (
    <section
      id="monitoring-first-check-pending"
      aria-labelledby="monitoring-active-heading"
      className="content-product px-4 pb-24 pt-8 sm:px-6 sm:pt-12"
    >
      <SetupProgress id="monitoring-active-progress" copy={copy} currentStep={5} />
      <Card tag="section" size="none" className="mx-auto mt-8 max-w-4xl border border-success/25">
        <div className="grid gap-8 p-6 sm:p-9 lg:grid-cols-[minmax(0,3fr)_minmax(18rem,2fr)] lg:p-12">
          <div>
            <span className="grid size-14 place-items-center rounded-2xl bg-success text-success-content">
              <Icon name="ph-check" className="size-7" />
            </span>
            <p className="text-label mt-6 text-success">{copy.eyebrow}</p>
            <DisplayHeading
              editorial
              id="monitoring-active-heading"
              level="h1"
              size="lg"
              className="mt-3"
            >
              {copy.heading}
            </DisplayHeading>
            <p className="mt-4 max-w-xl text-lg leading-relaxed text-base-content/70">
              {copy.body}
            </p>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-base-content/65">
              {copy.emailBoundary}
            </p>
            {resultPath !== null && (
              <Button
                trailingIcon="ph-arrow-right"
                href={resultPath}
                variant="primary"
                className="mt-7"
              >
                {copy.viewStartingResult}
              </Button>
            )}
          </div>
          <dl className="divide-y divide-base-content/10 rounded-2xl bg-base-100/70 px-5">
            <div className="py-5">
              <dt className={label}>{copy.frequencyLabel}</dt>
              <dd className="mt-2 font-black">{copy.frequency}</dd>
              <dd className="mt-1 text-sm text-base-content/65">{copy.frequencyNote}</dd>
            </div>
            <div className="py-5">
              <dt className={label}>{copy.nextCheckLabel}</dt>
              <dd>
                <LocalTime
                  id="active-next-check"
                  date={nextRunAt}
                  locale={locale}
                  prefix={copy.nextCheckPrefix}
                  className="mt-2 block font-black"
                />
              </dd>
            </div>
          </dl>
        </div>
      </Card>
    </section>
  );
};
