/**
 * The flow of a comparison. `compare_websites` starts a scan for each site
 * without a recent one, so it runs only after a click on a button with the word
 * "Scan". While a scan runs, the flow reads the reports, which starts nothing.
 */
import { addressOf, isSameSite } from "./address.ts";
import { compareResultFor, type SideState, type Sides } from "./comparison.ts";
import { compareEnd, obstacleText, winnerText } from "./compare-view.ts";
import { type Failure, noAnswer, type Report, type SiteResult } from "./report.ts";
import { isSlow, longerWait, newWait, runWait, type Shell } from "./scan-shell.ts";
import { type WatchStep, watchScan } from "./scan-watch.ts";
import {
  type AppState,
  type CompareScreen,
  current,
  goBack,
  open,
  type PairScreen,
  replace,
  type Site,
  update,
} from "./state.ts";

const COMPARE_TOOL = "compare_websites";

const BOTH_RUNNING: Sides = { left: "running", right: "running" };

const problemOf = (left: Site | null, right: Site | null): PairScreen["problem"] => {
  if (left === null) {
    return "invalid_left";
  }
  if (right === null) {
    return "invalid_right";
  }
  return isSameSite(left.domain, right.domain) ? "same" : null;
};

/** A scan of the last hour starts no new scan. The rest of the hour is for the call. */
const RECENT_MS = 50 * 60_000;

/** The server started no scan for a site whose report is older. A new comparison would then start one. */
const isRecent = ({ scannedAt }: Report): boolean =>
  scannedAt !== null && Date.now() - Date.parse(scannedAt) < RECENT_MS;

interface SideRead {
  readonly state: SideState;
  /** `false`: no usable answer. The state is then the one before. */
  readonly isAnswered: boolean;
}

const sideAfter = (before: SideState, result: SiteResult): SideRead => {
  switch (result.kind) {
    case "report":
      return { state: isRecent(result.report) ? "ready" : "failed", isAnswered: true };
    case "not_found":
      return { state: "failed", isAnswered: true };
    case "running":
      return { state: "running", isAnswered: true };
    case "failed":
      return { state: before, isAnswered: false };
  }
};

const running = (screen: CompareScreen, sides: Sides): CompareScreen => ({
  ...screen,
  phase: { kind: "running", slow: isSlow(screen), sides },
});

const isRunning = ({ left, right }: Sides): boolean => left === "running" || right === "running";

const stepOf = (left: SideRead, right: SideRead): WatchStep<Sides> => {
  const sides = { left: left.state, right: right.state };
  if (!isRunning(sides)) {
    return { kind: "end", end: sides };
  }
  return { kind: left.isAnswered && right.isAnswered ? "running" : "no_answer" };
};

interface CompareFlow {
  /** Checks the two addresses and compares the sites. Call it only for a click on a button with the word "Scan". */
  readonly start: (left: string, right: string) => void;
  /** Reads the reports again after the wait ended. */
  readonly checkAgain: (screen: CompareScreen, sides: Sides) => void;
}

export const compareFlow = (shell: Shell): CompareFlow => {
  const say = (screen: CompareScreen): void => {
    const ui = shell.ui();
    const { phase } = screen;
    const end = compareEnd(ui, phase);
    if (end !== null) {
      shell.say(`${end.title} ${end.body}`);
    } else if (phase.kind === "ready") {
      const { comparison } = phase;
      const text = comparison.comparable
        ? winnerText(ui, comparison)
        : obstacleText(ui, comparison);
      shell.say(`${ui.t("comparisonReady")} ${text}`);
    } else {
      shell.say(`${ui.t("scanning")}: ${screen.left.domain}, ${screen.right.domain}`);
    }
  };

  const setPhase = (screen: CompareScreen, phase: CompareScreen["phase"]): void => {
    const next = { ...screen, phase };
    shell.show(replace(shell.state(), next));
    say(next);
  };

  /** The sides on the screen, or `null` when it shows no running comparison. */
  const sidesNow = (): Sides | null => {
    const { screen } = current(shell.state());
    return screen.kind === "compare" && screen.phase.kind === "running" ? screen.phase.sides : null;
  };

  /** Shows the sides of a running comparison in their place. The focus stays. */
  const setSides = (sides: Sides): void => {
    const { screen } = current(shell.state());
    if (screen.kind === "compare" && screen.phase.kind === "running") {
      const phase = { ...screen.phase, sides };
      shell.update(update(shell.state(), { ...screen, phase }));
      shell.redraw();
    }
  };

  /** Reads one side, when its scan runs. `null`: the host ended the view. */
  const readSide = async (
    { domain }: Site,
    before: SideState,
    isShown: () => boolean,
  ): Promise<SideRead | null> => {
    if (before !== "running") {
      return { state: before, isAnswered: true };
    }
    const result = await shell.readReport(domain, isShown);
    return result === null ? null : sideAfter(before, result);
  };

  const readSides = async (
    screen: CompareScreen,
    isShown: () => boolean,
  ): Promise<WatchStep<Sides> | null> => {
    const sides = sidesNow();
    if (sides === null) {
      return null;
    }
    const [left, right] = await Promise.all([
      readSide(screen.left, sides.left, isShown),
      readSide(screen.right, sides.right, isShown),
    ]);
    if (left === null || right === null || !isShown()) {
      return null;
    }
    if (left.state !== sides.left || right.state !== sides.right) {
      setSides({ left: left.state, right: right.state });
    }
    return stepOf(left, right);
  };

  /** Waits until both scans end, and then asks for the comparison one more time. */
  const wait = (screen: CompareScreen): void => {
    const { id } = current(shell.state());
    const isShown = (): boolean => current(shell.state()).id === id;
    shell.whileShown(
      watchScan({
        read: () => readSides(screen, isShown),
        onEnd: (end) =>
          end.left === "failed" || end.right === "failed"
            ? setPhase(screen, { kind: "unfinished", sides: end })
            : void call(screen),
        onNoAnswer: () => stopWait(screen),
      }),
    );
  };

  const stopWait = (screen: CompareScreen): void =>
    setPhase(screen, { kind: "stopped", sides: sidesNow() ?? BOTH_RUNNING });

  /** Shows a running comparison with its timers. */
  const showRunning = (next: AppState, screen: CompareScreen): void => {
    shell.show(next);
    say(screen);
    runWait(shell, screen, () => stopWait(screen));
  };

  /** The comparison did not start. Refused addresses go back to their fields. */
  const refuse = (screen: CompareScreen, { cause, text }: Failure): void => {
    const before = goBack(shell.state());
    const { screen: previous } = current(before);
    if (cause.kind === "address" && previous.kind === "pair") {
      shell.show(replace(before, { ...previous, problem: "refused" }));
      shell.focus('[aria-invalid="true"]');
      return;
    }
    setPhase(screen, cause.kind === "limit" ? cause : { kind: "failed", text });
  };

  /** Calls the tool. `timeout`: the scans can run. `null`: the host ended the view. */
  const ask = async ({
    left,
    right,
  }: CompareScreen): Promise<ReturnType<typeof compareResultFor> | "timeout" | null> => {
    const reply = await shell.callTool(COMPARE_TOOL, { url_a: left.url, url_b: right.url });
    if (reply.ok) {
      return compareResultFor({ left, right }, reply.value);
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

  const call = async (screen: CompareScreen): Promise<void> => {
    const { id } = current(shell.state());
    const result = await ask(screen);
    if (result === null || current(shell.state()).id !== id) {
      return;
    }
    if (result === "timeout") {
      // A read is safe, and a second start is not.
      wait(screen);
      return;
    }
    switch (result.kind) {
      case "ready":
        setPhase(screen, result);
        return;
      case "running":
        setSides(result.sides);
        wait(screen);
        return;
      case "failed":
        refuse(screen, result);
    }
  };

  const compare = (left: Site, right: Site): void => {
    const { screen: from } = current(shell.state());
    const screen: CompareScreen = {
      kind: "compare",
      left,
      right,
      ...newWait(),
      phase: { kind: "running", slow: false, sides: BOTH_RUNNING },
    };
    showRunning((from.kind === "compare" ? replace : open)(shell.state(), screen), screen);
    void call(screen);
  };

  const start = (leftInput: string, rightInput: string): void => {
    const left = addressOf(leftInput);
    const right = addressOf(rightInput);
    const problem = problemOf(left, right);
    const { screen } = current(shell.state());
    if (screen.kind === "pair") {
      shell.update(
        replace(shell.state(), { kind: "pair", left: leftInput, right: rightInput, problem }),
      );
    }
    if (left !== null && right !== null && problem === null) {
      compare(left, right);
      return;
    }
    shell.redraw();
    shell.focus('[aria-invalid="true"]');
  };

  return {
    start,
    checkAgain: (screen, sides) => {
      const next = running({ ...screen, ...longerWait(screen) }, sides);
      showRunning(replace(shell.state(), next), next);
      wait(next);
    },
  };
};
