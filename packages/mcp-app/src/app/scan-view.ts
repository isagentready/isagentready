/** The Progress screen: a running scan, and each way in which it ends without a report. */
import { add, el } from "../dom.ts";
import type { ScanScreen } from "./state.ts";
import { button, card, message, openSiteLink, siteHeader, type Ui } from "./ui.ts";

/** The time since `startedAt` as minutes and seconds. */
export const elapsedText = (startedAt: number, now: number): string => {
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  return `${Math.floor(seconds / 60)}:${`${seconds % 60}`.padStart(2, "0")}`;
};

/** What a wait for a scan needs to draw itself. */
interface Wait {
  readonly startedAt: number;
  readonly slow: boolean;
}

/** The bar and the time of a running scan. `parts` come at the end of the card. */
export const progress = (
  ui: Ui,
  { startedAt, slow }: Wait,
  ...parts: ReadonlyArray<Element>
): Element => {
  const bar = el("div", "progress");
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", ui.t("scanning"));
  add(bar, el("span"));
  const row = el("div", "scan-row");
  const time = el("p", "muted", `${ui.t("elapsed")} `);
  add(time, el("span", "elapsed", elapsedText(startedAt, Date.now())));
  add(row, el("h2", "", ui.t("scanning")), time);
  // The text comes later, without a new screen. An empty line has no height.
  const slowLine = el("p", "slow", slow ? ui.t("scanSlow") : "");
  return card("message", row, bar, el("p", "muted", ui.t("scanTime")), slowLine, ...parts);
};

/** The title and the text of a scan without a report. `null`: the scan runs. */
export const scanEnd = (
  ui: Ui,
  phase: ScanScreen["phase"],
): { readonly title: string; readonly body: string } | null => {
  switch (phase.kind) {
    case "running":
      return null;
    case "stopped":
      return { title: ui.t("scanStopped"), body: ui.t("scanStoppedBody") };
    case "unfinished":
      return { title: ui.t("scanUnfinished"), body: ui.t("scanUnfinishedBody") };
    case "limit":
      return {
        title: ui.t("scanLimit"),
        body: ui.t("scanLimitBody", { minutes: `${phase.minutes}` }),
      };
    case "failed":
      return { title: ui.t("scanFailed"), body: phase.text ?? ui.t("noAnswer") };
  }
};

const endActions = (ui: Ui, screen: ScanScreen): ReadonlyArray<Element> => {
  const scanAgain = (className: string): Element =>
    button(className, ui.t("scanAgain"), () => ui.startScan(screen));
  switch (screen.phase.kind) {
    case "stopped":
      return [button("button", ui.t("checkAgain"), ui.retry)];
    case "limit":
      // A scan of a moment ago can have a report, and to read it takes no quota.
      return [
        button("button", ui.t("showReport"), () => ui.openReport(screen)),
        scanAgain("button button-quiet"),
      ];
    default:
      return [scanAgain("button")];
  }
};

export const scanView = (ui: Ui, screen: ScanScreen): Element => {
  const view = el("div", "report scan");
  const { phase } = screen;
  const end = scanEnd(ui, phase);
  add(
    view,
    siteHeader(ui, screen.domain, []),
    end === null
      ? progress(
          ui,
          { startedAt: screen.startedAt, slow: phase.kind === "running" && phase.slow },
          openSiteLink(ui, screen.domain),
        )
      : message(end.title, end.body, ...endActions(ui, screen), openSiteLink(ui, screen.domain)),
  );
  return view;
};
