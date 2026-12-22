/** What a flow that waits for a scan uses of the app, and the parts that such flows share. */
import type { Bridge } from "../bridge.ts";
import type { SiteResult } from "./report.ts";
import { elapsedText } from "./scan-view.ts";
import { type AppState, markSlow, type ReportScreen } from "./state.ts";
import type { Ui } from "./ui.ts";

/** A scan that takes longer gets a line about it. */
const SLOW_MS = 120_000;
/** The view waits no longer than this after a click. */
const LIMIT_MS = 300_000;

export interface Shell {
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
  /** Draws the current screen again. The place of the focus stays. */
  readonly redraw: () => void;
  /** Moves the focus to a control of the screen, when the view has the focus. */
  readonly focus: (selector: string) => void;
  readonly ui: () => Ui;
  /** Tells the result of a report screen to a screen reader. */
  readonly announce: (result: ReportScreen["result"]) => void;
  /** Waits for the answer of the host to the connection. `false`: the answer took too long. */
  readonly whenConnected: () => Promise<boolean>;
  readonly callTool: Bridge["callTool"];
  /** Reads the newest report, in the contract that the site has. `null`: the host ended the view. */
  readonly readReport: (domain: string, isShown: () => boolean) => Promise<SiteResult | null>;
  /** Reads the report of contract 3.2 when `newest` tells that the site has only that one. */
  readonly withOlder: (
    domain: string,
    newest: SiteResult | null,
    isShown: () => boolean,
  ) => Promise<SiteResult | null>;
}

/** The times of a wait, in milliseconds. */
interface WaitTimes {
  /** The click that the clock counts from. */
  readonly startedAt: number;
  readonly stopAt: number;
}

export const newWait = (): WaitTimes => ({ startedAt: Date.now(), stopAt: Date.now() + LIMIT_MS });

/** The same wait with a new limit, for a click on "Check again". */
export const longerWait = ({ startedAt }: WaitTimes): WaitTimes => ({ ...newWait(), startedAt });

export const isSlow = ({ startedAt }: WaitTimes): boolean => Date.now() >= startedAt + SLOW_MS;

/** Adds the line about a slow scan to the screen that is there, so the focus stays where it is. */
const showSlow = (shell: Shell): void => {
  shell.update(markSlow(shell.state()));
  const text = shell.ui().t("scanSlow");
  const line = shell.find(".slow");
  if (line !== null) {
    line.textContent = text;
  }
  shell.say(text);
};

/**
 * Runs the timers of a wait while the current screen is there: the clock, the
 * line about a slow scan, and the limit. The limit also counts the time before
 * the host answers.
 */
export const runWait = (shell: Shell, times: WaitTimes, onLimit: () => void): void => {
  const { startedAt, stopAt } = times;
  const clock = setInterval(() => {
    const node = shell.find(".elapsed");
    if (node !== null) {
      node.textContent = elapsedText(startedAt, Date.now());
    }
  }, 1000);
  const limit = setTimeout(onLimit, stopAt - Date.now());
  shell.whileShown(() => {
    clearInterval(clock);
    clearTimeout(limit);
  });
  if (!isSlow(times)) {
    const slow = setTimeout(() => showSlow(shell), startedAt + SLOW_MS - Date.now());
    shell.whileShown(() => clearTimeout(slow));
  }
};
