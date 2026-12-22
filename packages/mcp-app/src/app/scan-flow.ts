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
  goHome,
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
    runWait(shell, screen, () => setPhase(screen, { kind: "stopped" }));
  };

  const setPhase = (screen: ScanScreen, phase: ScanScreen["phase"]): void => {
    const next = { ...screen, phase };
    showScan(replace(shell.state(), next), next);
  };

  const showReport = (screen: ScanScreen, report: Report, recent: boolean): void => {
    shell.show(finishScan(shell.state(), screen, report, recent));
    shell.announce({ kind: "report", report });
  };

  /** Shows the scan as running, also when it runs for some time. */
  const showRunning = (screen: ScanScreen): void => {
    const next = { ...screen, phase: { kind: "running", slow: isSlow(screen) } } as const;
    showScan(replace(shell.state(), next), next);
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

  /** The scan has a report, but the app cannot read it. "Try again" there only reads. */
  const showUnread = ({ domain, url }: ScanScreen, result: Failure): void => {
    shell.show(replace(shell.state(), { kind: "report", domain, url, recent: false, result }));
    shell.announce(result);
  };

  /** Shows Home with the refused address in its field, so that the person can correct it. */
  const correct = ({ domain, url }: ScanScreen): void => {
    const home = goHome(shell.state());
    const { screen } = current(home);
    const typed = screen.kind === "home" ? screen.input : "";
    const isTyped = isSameSite(addressOf(typed)?.domain ?? "", domain);
    shell.show(replace(home, { kind: "home", input: isTyped ? typed : url, problem: "refused" }));
    shell.focus("input");
  };

  /** The start gave no scan. */
  const refuse = (screen: ScanScreen, failure: Failure): void => {
    const { cause, text } = failure;
    switch (cause.kind) {
      case "address":
        correct(screen);
        return;
      case "contract":
        showUnread(screen, failure);
        return;
      case "limit":
        setPhase(screen, cause);
        return;
      case "other":
        setPhase(screen, { kind: "failed", text });
    }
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
    const isInTime = await shell.whenConnected();
    if (isCurrent() && !isInTime) {
      // Too long after the click for a scan.
      setPhase(screen, { kind: "failed", text: null });
    }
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
    follow: (site) => showRunning(newScan(site)),
    checkAgain: (screen) => showRunning({ ...screen, ...longerWait(screen) }),
  };
};
