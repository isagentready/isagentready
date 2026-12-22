/** The summary of a page report without a result: why, what to do, and the facts of the gate. */
import { m } from "@isagentready/i18n";
import type { PageReportView } from "@isagentready/scan-page/page-scan";
import { JourneyStrip, type JourneyStep } from "@isagentready/ui/features/journey-strip";
import type { ReactElement } from "react";
import { outcomeLabel, reasonText, stepDesign } from "../report-copy.ts";
import type { RescanTarget } from "../rescan-form.tsx";
import { GateFacts, Outcome, Remedy, RobotsGroups } from "../unscored-report.tsx";

type Gate = NonNullable<PageReportView["access_gate"]>;

/** The steps of a page scan that the access gate stopped. */
const stoppedSteps = (report: PageReportView, gate: Gate): ReadonlyArray<JourneyStep> => [
  {
    id: "gate",
    label: m.web_get_in_87af006c(),
    detail: gate.checkpoint.details,
    state: { kind: "failed", label: m.web_failed_312c054e() },
  },
  ...report.journey.map((step): JourneyStep => ({
    id: step.step,
    label: stepDesign[step.step].label(),
    state: { kind: "not_reached", label: m.web_not_reached_39cbf6f6() },
  })),
];

/** Where the scan of the page stopped, the remedy and the robots.txt groups of the site. */
const StoppedAtGate = ({
  report,
  gate,
  rescan,
  completedAt,
  locale,
}: {
  readonly report: PageReportView;
  readonly gate: Gate;
  readonly rescan: RescanTarget;
  readonly completedAt: string | null;
  readonly locale: string;
}): ReactElement => {
  // A page that does not exist needs another URL. An allowlist does not help it.
  const wrongUrl = gate.remedy.id === "check_url";
  return (
    <>
      <div className="mt-12 flex flex-col gap-3.5">
        <h2 className="text-[15px] font-semibold leading-5 text-base-content">
          {m.web_the_scan_stopped_at_the_gate_702b3d2b()}
        </h2>
        <JourneyStrip label={m.web_agent_journey_1d096d1c()} steps={stoppedSteps(report, gate)} />
      </div>
      <div className="mt-10 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Remedy
          title={wrongUrl ? m.web_check_the_url_then_rescan_77cb7dd4() : undefined}
          identity={!wrongUrl}
          message={gate.remedy.message.text}
          rescan={rescan}
          locale={locale}
        />
        <GateFacts
          report={{
            gate,
            reason: report.outcome.reason,
            completedAt,
            pageLabel: m.rendering_page_ed8f1c88(),
          }}
          locale={locale}
        />
      </div>
      {!wrongUrl && (
        <RobotsGroups
          policy={gate.robots_policy}
          challenged={report.outcome.reason === "access_challenge"}
          locale={locale}
        />
      )}
    </>
  );
};

export const PageOutcome = ({
  report,
  rescan,
  completedAt,
  locale,
}: {
  readonly report: PageReportView;
  readonly rescan: RescanTarget;
  readonly completedAt: string | null;
  readonly locale: string;
}): ReactElement => {
  const { access_gate: gate, outcome } = report;
  return (
    <>
      <Outcome
        label={outcomeLabel(outcome.status)}
        blocked={gate !== null}
        note={m.web_no_result_7d289551()}
      >
        {gate?.blocker.message.text ?? reasonText(outcome.reason)}
      </Outcome>
      {gate !== null && (
        <StoppedAtGate
          report={report}
          gate={gate}
          rescan={rescan}
          completedAt={completedAt}
          locale={locale}
        />
      )}
    </>
  );
};
