/**
 * The browser script of the fake host. It loads the view in a sandboxed
 * iframe, says what `protocol.ts` gives and logs each message of the view in
 * `window.hostLog`. `window.sendToView` sends a message to the view.
 */
import { type Fields, isFields } from "../src/values.ts";
import { hostMessages } from "./protocol.ts";
import type { FakeHostPage, FakeHostSetup } from "./setup.ts";

const WIDTHS: ReadonlyArray<string> = ["320", "400", "760"];
const THEMES: ReadonlyArray<string> = ["light", "dark"];

/** Connects the host to `frame`. The result loads a setup into the frame. */
const startHost = (frame: HTMLIFrameElement): ((setup: FakeHostSetup) => void) => {
  const log: Array<Fields> = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let setup: FakeHostSetup | undefined;

  const send = (message: Fields): void =>
    frame.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, "*");

  const receive = (current: FakeHostSetup, message: Fields): void => {
    log.push(message);
    for (const { message: next, afterMs } of hostMessages(current, message)) {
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
  frame.addEventListener("load", () => {
    if (setup?.protocol.mode === "legacy") {
      send(setup.protocol.message);
    }
  });
  Reflect.set(window, "hostLog", log);
  Reflect.set(window, "sendToView", send);

  return (next) => {
    // A late answer to the old view must not reach the new view.
    timers.forEach(clearTimeout);
    timers.clear();
    log.length = 0;
    setup = next;
    frame.srcdoc = next.view;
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
const addToolbar = (
  states: FakeHostPage["states"],
  frame: HTMLIFrameElement,
  load: (setup: FakeHostSetup) => void,
): void => {
  const state = select("State", Object.keys(states));
  const theme = select("Theme", THEMES);
  const width = select("Width", WIDTHS);
  const apply = (): void => {
    const setup = states[state.value];
    frame.style.width = `${width.value}px`;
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
    addToolbar(page.states, frame, load);
  } else {
    Object.values(page.states).forEach(load);
  }
}
