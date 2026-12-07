import type { ReactElement } from "react";
import { DisplayHeading } from "../atoms/display-heading.tsx";
import { Card } from "../cards/card.tsx";
import { Button } from "../core/button.tsx";
import { Icon } from "../core/icon.tsx";
import { cx } from "../lib/cx.ts";
import {
  existingRunCopy,
  type MonitoringLocale,
  type ResultKind,
  type RunState,
  type RunTone,
} from "./copy.ts";
import { LocalTime } from "./local-time.tsx";
import { SetupProgress } from "./setup-progress.tsx";

export type MonitoringExistingRunProps = {
  readonly locale: MonitoringLocale;
  /** The state of the latest run. An unknown state shows as a failed run. */
  readonly state: RunState;
  readonly lastCheckedAt?: Date | null | undefined;
  readonly nextCheckAt?: Date | null | undefined;
  /** The kind of the available result. Without it, the page has no result link. */
  readonly result?: ResultKind | null | undefined;
  readonly resultPath?: string | null | undefined;
};

const toneClasses: Readonly<Record<RunTone, string>> = {
  positive: "bg-success/15 text-success",
  attention: "bg-warning/15 text-warning",
  danger: "bg-error/15 text-error",
  pending: "bg-warning/15 text-warning",
  neutral: "bg-info/15 text-info",
};

const label = "text-xs font-bold uppercase tracking-[0.12em] text-base-content/70";

/** The latest monitoring status of a site with the times of the latest and the next check. */
export const MonitoringExistingRun = ({
  locale,
  state,
  lastCheckedAt = null,
  nextCheckAt = null,
  result = null,
  resultPath = null,
}: MonitoringExistingRunProps): ReactElement => {
  const copy = existingRunCopy(locale, state, result);
  return (
    <section
      id="monitoring-existing-run"
      aria-labelledby="monitoring-existing-run-heading"
      className="content-product px-4 pb-24 pt-8 sm:px-6 sm:pt-12"
    >
      <SetupProgress id="monitoring-active-progress" copy={copy} currentStep={5} />
      <Card tag="section" surface="elevated" size="none" className="mx-auto mt-8 max-w-4xl">
        <div className="grid min-w-0 gap-7 p-6 sm:p-9 lg:grid-cols-[minmax(0,3fr)_minmax(17rem,2fr)] lg:p-12">
          <div className="min-w-0">
            <span
              id="monitoring-existing-run-status"
              data-run-state={state}
              data-tone={copy.tone}
              className={cx("grid size-14 place-items-center rounded-2xl", toneClasses[copy.tone])}
            >
              <Icon name={copy.icon} className="size-7" />
            </span>
            <p className="text-label mt-6 text-base-content/65">{copy.eyebrow}</p>
            <DisplayHeading
              editorial
              id="monitoring-existing-run-heading"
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
              {copy.boundary}
            </p>
            {resultPath !== null && copy.viewResult !== null && (
              <Button
                trailingIcon="ph-arrow-right"
                href={resultPath}
                variant="primary"
                className="mt-7"
              >
                {copy.viewResult}
              </Button>
            )}
          </div>
          <dl className="min-w-0 divide-y divide-base-content/10 rounded-2xl bg-base-100/70 px-5">
            {lastCheckedAt !== null && (
              <div className="py-5">
                <dt className={label}>{copy.checkTimeLabel}</dt>
                <dd>
                  <LocalTime
                    id="latest-scheduled-check-time"
                    date={lastCheckedAt}
                    locale={locale}
                    prefix={copy.timePrefix}
                    className="mt-2 block font-black"
                  />
                </dd>
              </div>
            )}
            {nextCheckAt !== null && (
              <div className="py-5">
                <dt className={label}>{copy.nextCheckLabel}</dt>
                <dd>
                  <LocalTime
                    id="existing-run-next-check"
                    date={nextCheckAt}
                    locale={locale}
                    prefix={copy.timePrefix}
                    className="mt-2 block font-black"
                  />
                </dd>
              </div>
            )}
          </dl>
        </div>
      </Card>
    </section>
  );
};
