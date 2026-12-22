/**
 * The flow of a scan: the start, the wait for the report, and each way in which
 * a scan ends. Only `start` starts a scan.
 */
import type { Bridge } from "../bridge.ts";
import { type Failure, noAnswer, type Report, type SiteResult, siteResultFor } from "./report.ts";
import { elapsedText, scanEnd } from "./scan-view.ts";
import { watchScan } from "./scan-watch.ts";
import {
  type AppState,
  current,
  finishScan,
  goBack,
  markSlow,
  open,
  replace,
  type ScanScreen,
  type Screen,
  type Site,
} from "./state.ts";
import type { Ui } from "./ui.ts";

const SCAN_TOOL = "scan_website";
/** A scan that takes longer gets a line about it. */
const SLOW_MS = 120_000;

/** What the flow uses of the app. */
interface Shell {
  readonly state: () => AppState;
  /** Changes the state without a new screen. */
  readonly update: (next: AppState) => void;
  /** Shows a new screen. This stops each timer of the screen before. */
  readonly show: (next: AppState) => void;
  /** Runs `stop` when the current screen goes away, and at the teardown. */
  readonly whileShown: (stop: () => void) => void;
  /** Tells a text to a screen reader. */
  readonly say: (text: string) => void;
  readonly find: (selector: string) => HTMLElement | null;
  /** Moves the focus to a control of the screen, when the view has the focus. */
  readonly focus: (selector: string) => void;
  readonly ui: () => Ui;
  readonly announceReport: (report: Report) => void;
  /** Waits for the answer of the host to the connection. */
  readonly whenConnected: () => Promise<void>;
  readonly callTool: Bridge["callTool"];
  /** Reads the newest report. `null`: the host ended the view. */
  readonly read: (domain: string, version: "4.0") => Promise<SiteResult | null>;
  readonly withOlder: (
    domain: string,
    newest: SiteResult | null,
    isShown: () => boolean,
  ) => Promise<SiteResult | null>;
}

interface ScanFlow {
  /** Starts a scan. Call it only for a click on a button with the word "Scan". */
  readonly start: (site: Site) => Promise<void>;
  /** Waits for a scan that someone else started. */
  readonly follow: (site: Site) => void;
  /** Reads the report again after the wait ended. It starts no scan. */
  readonly checkAgain: (screen: ScanScreen) => void;
}

const newScan = ({ domain, url }: Site): ScanScreen => ({
  kind: "scan",
  domain,
  url,
  startedAt: Date.now(),
  phase: { kind: "running", slow: false },
});

const isWorthBack = (screen: Screen): boolean =>
  screen.kind === "home" || (screen.kind === "report" && screen.result.kind === "report");

export const scanFlow = (shell: Shell): ScanFlow => {
  /** Shows the scan screen in its phase, and tells it to a screen reader. */
  const showScan = (next: AppState, screen: ScanScreen): void => {
    shell.show(next);
    const ui = shell.ui();
    const end = scanEnd(ui, screen.phase);
    if (end !== null) {
      shell.say(`${end.title} ${end.body}`);
      return;
    }
    shell.say(`${ui.t("scanning")}: ${screen.domain}`);
    const clock = setInterval(() => {
      const node = shell.find(".elapsed");
      if (node !== null) {
        node.textContent = elapsedText(screen.startedAt, Date.now());
      }
    }, 1000);
    shell.whileShown(() => clearInterval(clock));
  };

  const setPhase = (screen: ScanScreen, phase: ScanScreen["phase"]): void => {
    const next = { ...screen, phase };
    showScan(replace(shell.state(), next), next);
  };

  const showReport = (screen: ScanScreen, report: Report, recent: boolean): void => {
    shell.show(finishScan(shell.state(), screen, report, recent));
    shell.announceReport(report);
  };

  /** Adds the line to the screen that is there, so the focus stays where it is. */
  const showSlow = (): void => {
    shell.update(markSlow(shell.state()));
    const text = shell.ui().t("scanSlow");
    const line = shell.find(".slow");
    if (line !== null) {
      line.textContent = text;
    }
    shell.say(text);
  };

  /** Reads the report until the scan of the current screen ends. */
  const wait = (screen: ScanScreen): void =>
    shell.whileShown(
      watchScan({
        read: () => shell.read(screen.domain, "4.0"),
        slowAfterMs: Math.max(0, screen.startedAt + SLOW_MS - Date.now()),
        onSlow: showSlow,
        onEnd: (end) =>
          end.kind === "report" ? showReport(screen, end.report, false) : setPhase(screen, end),
      }),
    );

  /** The scan did not start. A refused address goes back to its field. */
  const refuse = (screen: ScanScreen, { cause, text }: Failure): void => {
    const before = goBack(shell.state());
    const { screen: previous } = current(before);
    if (cause.kind === "address" && previous.kind === "home") {
      shell.show(replace(before, { ...previous, problem: "refused" }));
      shell.focus("input");
      return;
    }
    setPhase(screen, cause.kind === "limit" ? cause : { kind: "failed", text });
  };

  /** The answer of the start. A recent scan gives its report at once. */
  const settleStart = (screen: ScanScreen, result: SiteResult): void => {
    switch (result.kind) {
      case "running":
        wait(screen);
        return;
      case "report":
        showReport(screen, result.report, true);
        return;
      case "not_found":
        setPhase(screen, { kind: "unfinished" });
        return;
      case "failed":
        refuse(screen, result);
    }
  };

  /** Calls the scan tool. `timeout`: the scan can run. `null`: the host ended the view. */
  const callScan = async (
    site: Site,
    isShown: () => boolean,
  ): Promise<SiteResult | "timeout" | null> => {
    const reply = await shell.callTool(SCAN_TOOL, {
      url: site.url,
      contract_version: "4.0",
      locale: shell.ui().language,
    });
    if (reply.ok) {
      return shell.withOlder(site.domain, siteResultFor(site.domain, reply.value), isShown);
    }
    switch (reply.failure.kind) {
      case "timeout":
        return "timeout";
      case "closed":
        return null;
      default:
        return noAnswer;
    }
  };

  const start = async (site: Site): Promise<void> => {
    const screen = newScan(site);
    // "Back" returns to Home and to a report, not to a screen without a report.
    const put = isWorthBack(current(shell.state()).screen) ? open : replace;
    showScan(put(shell.state(), screen), screen);
    const { id } = current(shell.state());
    const isCurrent = (): boolean => current(shell.state()).id === id;
    await shell.whenConnected();
    const result = isCurrent() ? await callScan(site, isCurrent) : null;
    if (result === null || !isCurrent()) {
      return;
    }
    if (result === "timeout") {
      // A read is safe, and a second start is not.
      wait(screen);
      return;
    }
    settleStart(screen, result);
  };

  return {
    start,
    follow: (site) => {
      const screen = newScan(site);
      showScan(replace(shell.state(), screen), screen);
      wait(screen);
    },
    checkAgain: (screen) => {
      setPhase(screen, { kind: "running", slow: false });
      wait(screen);
    },
  };
};
