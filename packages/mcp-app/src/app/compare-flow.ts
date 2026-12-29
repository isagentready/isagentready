/**
 * The flow of a comparison. `compare_websites` starts a scan for each site
 * without a recent one, so each call of it follows a click on a button with
 * the word "Scan". While scans run, the flow polls `get_comparison_results`,
 * which starts no scan and returns the comparison automatically once both
 * scans finish.
 */
import { addressOf, isSameSite } from "./address.ts";
import { compareResultFor, type Comparison, type Sides } from "./comparison.ts";
import { compareEnd, obstacleText, sidesText, winnerText } from "./compare-view.ts";
import { type Failure, noAnswer } from "./report.ts";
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
const READ_COMPARE_TOOL = "get_comparison_results";

const BOTH_RUNNING: Sides = { left: "running", right: "running" };

type CompareEnd =
  | { readonly kind: "ready"; readonly comparison: Comparison }
  | { readonly kind: "unfinished"; readonly sides: Sides };

const problemOf = (left: Site | null, right: Site | null): PairScreen["problem"] => {
  if (left === null) {
    return "invalid_left";
  }
  if (right === null) {
    return "invalid_right";
  }
  return isSameSite(left.domain, right.domain) ? "same" : null;
};

const running = (screen: CompareScreen, sides: Sides): CompareScreen => ({
  ...screen,
  phase: { kind: "running", slow: isSlow(screen), sides },
});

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
    const sides = "sides" in phase ? sidesText(ui, screen, phase.sides) : "";
    if (end !== null) {
      shell.say([end.title, sides, end.body].filter(Boolean).join(" "));
    } else if (phase.kind === "ready") {
      const { comparison } = phase;
      const text = comparison.comparable
        ? winnerText(ui, comparison)
        : obstacleText(ui, comparison);
      shell.say(`${ui.t("comparisonReady")} ${text}`);
    } else {
      shell.say(sides);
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

  /** Shows the sides of a running comparison in their place, and tells them. The focus stays. */
  const setSides = (sides: Sides): void => {
    const { screen } = current(shell.state());
    if (screen.kind === "compare" && screen.phase.kind === "running") {
      const next = { ...screen, phase: { ...screen.phase, sides } };
      shell.update(update(shell.state(), next));
      shell.redraw();
      say(next);
    }
  };

  const stepFor = (
    result: ReturnType<typeof compareResultFor>,
    before: Sides,
  ): WatchStep<CompareEnd> => {
    switch (result.kind) {
      case "ready":
        return { kind: "end", end: result };
      case "not_found":
        return { kind: "end", end: { kind: "unfinished", sides: result.sides } };
      case "running":
        if (result.sides.left !== before.left || result.sides.right !== before.right) {
          setSides(result.sides);
        }
        return { kind: "running" };
      case "failed":
        return { kind: "no_answer" };
    }
  };

  /** Reads the comparison without starting a scan. `null`: the host ended the view or screen changed. */
  const readComparison = async (
    screen: CompareScreen,
    isShown: () => boolean,
  ): Promise<WatchStep<CompareEnd> | null> => {
    const before = sidesNow();
    if (before === null) {
      return null;
    }
    const reply = await shell.callTool(READ_COMPARE_TOOL, {
      url_a: screen.left.url,
      url_b: screen.right.url,
    });
    if (!reply.ok) {
      return reply.failure.kind === "closed" ? null : { kind: "no_answer" };
    }
    return isShown() ? stepFor(compareResultFor(screen, reply.value), before) : null;
  };

  /** Waits until the comparison is ready or a scan fails. Uses the read-only tool, so it starts no scan. */
  const wait = (screen: CompareScreen): void => {
    const { id } = current(shell.state());
    const isShown = (): boolean => current(shell.state()).id === id;
    shell.whileShown(
      watchScan({
        read: () => readComparison(screen, isShown),
        onEnd: (end) => setPhase(screen, end),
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
      shell.focus("[aria-describedby]");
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
      case "not_found":
        setPhase(screen, { kind: "unfinished", sides: result.sides });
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
    shell.focus("[aria-describedby]");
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
