/**
 * The benchmark research pages:
 * `/:locale/research/state-of-agent-ready-web` and
 * `/:locale/research/state-of-agent-ready-web/:version`.
 *
 * Every table, number and limitation and the chart render on the server without JavaScript. The
 * stage tabs switch the checkpoint panels on a click or with the arrow keys.
 */
import type { BenchmarkReportView } from "@isagentready/rankings-page/benchmark-model";
import type { ReactElement } from "react";
import type { BenchmarkLoad } from "../server/benchmark-page.ts";
import type { PageContext } from "../shell/context.ts";
import { Attrition, AttritionReasons } from "./benchmark/attrition.tsx";
import { Checkpoints } from "./benchmark/checkpoints.tsx";
import { Cite, Limitations } from "./benchmark/closing.tsx";
import { Distribution } from "./benchmark/distribution.tsx";
import { Funnel } from "./benchmark/funnel.tsx";
import { ReportHeader } from "./benchmark/header.tsx";
import { Sampling } from "./benchmark/sampling.tsx";
import { BenchmarkEmpty, BenchmarkUnavailable } from "./benchmark/states.tsx";
import { Frame } from "./rankings/frame.tsx";

const BenchmarkReportPage = ({
  context,
  report,
}: {
  readonly context: PageContext;
  readonly report: BenchmarkReportView;
}): ReactElement => {
  const { locale } = context;
  const latestPath = `/${locale}/research/state-of-agent-ready-web`;
  const permanentPath = `${latestPath}/${encodeURIComponent(report.version)}`;
  return (
    <Frame
      context={context}
      header={<ReportHeader report={report} locale={locale} permanentPath={permanentPath} />}
    >
      <Distribution report={report} locale={locale} />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <Funnel report={report} locale={locale} />
        <Checkpoints key={report.version} groups={report.checkpointGroups} locale={locale} />
      </div>
      <div className="hidden items-start gap-4 has-[section]:grid lg:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
        <Sampling report={report} locale={locale} />
        <div className="flex min-w-0 flex-col gap-4">
          <Attrition report={report} locale={locale} />
          <AttritionReasons report={report} locale={locale} />
        </div>
      </div>
      <Limitations codes={report.limitations} />
      <Cite report={report} latestPath={latestPath} permanentPath={permanentPath} />
    </Frame>
  );
};

const isLoad = (value: unknown): value is BenchmarkLoad =>
  typeof value === "object" && value !== null && "kind" in value;

/** Route component for the benchmark research index and version routes. */
export const BenchmarkRouteView = ({
  context,
  loaded,
}: {
  readonly context: PageContext;
  readonly loaded: unknown;
}): ReactElement | null => {
  if (!isLoad(loaded)) {
    return null;
  }
  switch (loaded.kind) {
    case "empty":
      return <BenchmarkEmpty context={context} />;
    case "report":
      return <BenchmarkReportPage context={context} report={loaded.report} />;
    case "not-found":
    case "unavailable":
      return <BenchmarkUnavailable context={context} />;
    default: {
      const exhaustive: never = loaded;
      return exhaustive;
    }
  }
};
