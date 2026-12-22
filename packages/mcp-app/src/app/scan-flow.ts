/**
 * The flow of a scan: the start, the wait for the report, and each way in which
 * a scan ends. Only `start` starts a scan.
 */
import { addressOf, isSameSite } from "./address.ts";
import { type Failure, noAnswer, type Report, type SiteResult, siteResultFor } from "./report.ts";
import { isSlow, longerWait, newWait, runWait, type Shell } from "./scan-shell.ts";
import { scanEnd } from "./scan-view.ts";
import { type WatchStep, watchScan } from "./scan-watch.ts";
import {
  type AppState,
  current,
  finishScan,
  goBack,
  open,
  replace,
  type ScanScreen,
  type Screen,
  type Site,
} from "./state.ts";

const SCAN_TOOL = "scan_website";

interface ScanFlow {
  /** Starts a scan. Call it only for a click on a button with the word "Scan". */
  readonly start: (site: Site) => Promise<void>;
  /** Waits for a scan that someone else started. */
  readonly follow: (site: Site) => void;
  /** Shows a running scan that another screen covered, and waits on. It starts no scan. */
  readonly resume: (trail: AppState, screen: ScanScreen) => void;
  /** Reads the report again after the wait ended. It starts no scan. */
  readonly checkAgain: (screen: ScanScreen) => void;
}

/** The end of a scan is its report, or `null` for a scan without one. */
const stepOf = (result: SiteResult | null): WatchStep<Report | null> | null => {
  switch (result?.kind) {
    case undefined:
      return null;
    case "report":
      return { kind: "end", end: result.report };
    case "not_found":
      // The scan was there, so no result means that it failed or that someone canceled it.
      return { kind: "end", end: null };
    case "running":
      return { kind: "running" };
    case "failed":
      return { kind: "no_answer" };
  }
};

const newScan = ({ domain, url }: Site): ScanScreen => ({
  kind: "scan",
  domain,
  url,
  ...newWait(),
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
    // Without a connection, the host got no request, so no scan can finish.
    runWait(shell, screen, () =>
      setPhase(screen, shell.isConnected() ? { kind: "stopped" } : { kind: "failed", text: null }),
    );
  };

  const setPhase = (screen: ScanScreen, phase: ScanScreen["phase"]): void => {
    const next = { ...screen, phase };
    showScan(replace(shell.state(), next), next);
  };

  const showReport = (screen: ScanScreen, report: Report, recent: boolean): void => {
    shell.show(finishScan(shell.state(), screen, report, recent));
    shell.announceReport(report);
  };

  /** Shows the scan as running, also when it runs for some time. */
  const showRunning = (state: AppState, screen: ScanScreen): void => {
    const next = { ...screen, phase: { kind: "running", slow: isSlow(screen) } } as const;
    showScan(replace(state, next), next);
    wait(next);
  };

  /** Reads the state of the scan. A scan of an older methodology has a report of contract 3.2. */
  const readStep = async (domain: string): Promise<ReturnType<typeof stepOf>> => {
    const { id } = current(shell.state());
    const isShown = (): boolean => current(shell.state()).id === id;
    return stepOf(await shell.withOlder(domain, await shell.read(domain, "4.0"), isShown));
  };

  /** Reads the report until the scan of the current screen ends. */
  const wait = (screen: ScanScreen): void =>
    shell.whileShown(
      watchScan({
        read: () => readStep(screen.domain),
        onEnd: (report) =>
          report === null
            ? setPhase(screen, { kind: "unfinished" })
            : showReport(screen, report, false),
        onNoAnswer: () => setPhase(screen, { kind: "stopped" }),
      }),
    );

  /** The scan did not start. A refused address goes back to its field. */
  const refuse = (screen: ScanScreen, { cause, text }: Failure): void => {
    const before = goBack(shell.state());
    const { screen: previous } = current(before);
    // A report of the host can cover Home, and then the field has another site.
    const isInField =
      previous.kind === "home" &&
      isSameSite(addressOf(previous.input)?.domain ?? "", screen.domain);
    if (cause.kind === "address" && isInField) {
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
    follow: (site) => showRunning(shell.state(), newScan(site)),
    resume: showRunning,
    checkAgain: (screen) => showRunning(shell.state(), { ...screen, ...longerWait(screen) }),
  };
};
