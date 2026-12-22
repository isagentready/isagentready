/** What a flow that waits for a scan uses of the app, and the parts that such flows share. */
import type { Bridge } from "../bridge.ts";
import type { Report, SiteResult } from "./report.ts";
import { elapsedText } from "./scan-view.ts";
import { type AppState, markSlow } from "./state.ts";
import type { Ui } from "./ui.ts";

/** A scan that takes longer gets a line about it. */
const SLOW_MS = 120_000;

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

/** Shows the waiting time each second, while the current screen is there. */
export const runClock = (shell: Shell, startedAt: number): void => {
  const clock = setInterval(() => {
    const node = shell.find(".elapsed");
    if (node !== null) {
      node.textContent = elapsedText(startedAt, Date.now());
    }
  }, 1000);
  shell.whileShown(() => clearInterval(clock));
};

/** The time until the line about a slow scan. */
export const slowAfter = (startedAt: number): number =>
  Math.max(0, startedAt + SLOW_MS - Date.now());

/** Adds the line about a slow scan to the screen that is there, so the focus stays where it is. */
export const showSlow = (shell: Shell): void => {
  shell.update(markSlow(shell.state()));
  const text = shell.ui().t("scanSlow");
  const line = shell.find(".slow");
  if (line !== null) {
    line.textContent = text;
  }
  shell.say(text);
};
