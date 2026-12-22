/**
 * The browser script of the fake host. It loads the view in a sandboxed
 * iframe, says what `protocol.ts` gives and logs each message of the view in
 * `window.hostLog`. `window.sendToView` sends a message to the view.
 */
import { type Fields, isFields } from "../src/values.ts";
import { hostMessages, requestKey } from "./protocol.ts";
import type { FakeHostPage, FakeHostSetup } from "./setup.ts";

const WIDTHS: ReadonlyArray<string> = ["320", "400", "760"];
const THEMES: ReadonlyArray<string> = ["light", "dark"];

/**
 * Starts the host. The result loads a setup into a new iframe. A new iframe has
 * a new window, so no message of the old view counts for the new view.
 */
const startHost = (first: HTMLIFrameElement): ((setup: FakeHostSetup) => void) => {
  const log: Array<Fields> = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let frame = first;
  let setup: FakeHostSetup | undefined;

  const send = (message: Fields): void =>
    frame.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, "*");

  const receive = (current: FakeHostSetup, message: Fields): void => {
    const key = requestKey(message);
    const calls = log.filter((earlier) => requestKey(earlier) === key).length;
    log.push(message);
    for (const { message: next, afterMs } of hostMessages(current, message, calls)) {
      if (afterMs === undefined) {
        send(next);
      } else {
        timers.add(setTimeout(() => send(next), afterMs));
      }
    }
  };

  window.addEventListener("message", (event) => {
    if (event.source === frame.contentWindow && setup !== undefined && isFields(event.data)) {
      receive(setup, event.data);
    }
  });
  Reflect.set(window, "hostLog", log);
  Reflect.set(window, "sendToView", send);

  return (next) => {
    timers.forEach(clearTimeout);
    timers.clear();
    log.length = 0;
    setup = next;
    const view = document.createElement("iframe");
    view.title = "View";
    view.setAttribute("sandbox", "allow-scripts");
    view.srcdoc = next.view;
    const { protocol } = next;
    if (protocol.mode === "legacy") {
      view.addEventListener("load", () => send(protocol.message));
    }
    frame.replaceWith(view);
    frame = view;
  };
};

const select = (label: string, values: ReadonlyArray<string>): HTMLSelectElement => {
  const control = document.createElement("select");
  control.setAttribute("aria-label", label);
  for (const value of values) {
    control.add(new Option(value));
  }
  document.getElementById("toolbar")?.appendChild(control);
  return control;
};

/** The toolbar for a person: the state, the theme and the width of the view. */
const addToolbar = (states: FakeHostPage["states"], load: (setup: FakeHostSetup) => void): void => {
  const state = select("State", Object.keys(states));
  const theme = select("Theme", THEMES);
  const width = select("Width", WIDTHS);
  const apply = (): void => {
    const setup = states[state.value];
    document.body.style.setProperty("--view-width", `${width.value}px`);
    document.body.dataset["theme"] = theme.value;
    if (setup !== undefined) {
      load({ ...setup, hostContext: { ...setup.hostContext, theme: theme.value } });
    }
  };
  for (const control of [state, theme, width]) {
    control.addEventListener("change", apply);
  }
  apply();
};

/** `page.ts` writes the data, so a check of the outer shape is enough. */
const isPage = (value: unknown): value is FakeHostPage =>
  isFields(value) && isFields(value["states"]);

const frame = document.querySelector("iframe");
const page: unknown = JSON.parse(document.getElementById("fake-host")?.textContent ?? "null");
if (frame !== null && isPage(page)) {
  const load = startHost(frame);
  if (page.toolbar) {
    addToolbar(page.states, load);
  } else {
    Object.values(page.states).forEach(load);
  }
}
