/** The app view in happy-dom. The test plays the host. */
import { vi } from "@effect/vitest";
import { startApp } from "../../src/app/app.ts";
import type { AppConfig } from "../../src/app/config.ts";
import { appCopy } from "../../src/app/copy.ts";
import { type Fields, fieldsOf } from "../../src/values.ts";
import recorded from "../fixtures/tool-results.json" with { type: "json" };

export const config: AppConfig = {
  base: "https://isagentready.com",
  copy: { en: appCopy("en"), nl: appCopy("nl") },
};

export const results = fieldsOf(recorded);

/** The structured content of a recorded result. */
export const contentOf = (name: string): Fields =>
  fieldsOf(fieldsOf(results[name])["structuredContent"]);

/** A recorded result with the name of another site. */
export const resultFor = (name: string, domain = "isagentready.com"): Fields => ({
  ...fieldsOf(results[name]),
  structuredContent: { ...contentOf(name), domain },
});

interface ToolCall {
  readonly id: unknown;
  readonly name: unknown;
  readonly args: Fields;
}

interface AppHost {
  readonly root: HTMLElement;
  /** Each message of the view. */
  readonly sent: ReadonlyArray<Fields>;
  readonly say: (message: Fields) => Promise<void>;
  readonly connect: (hostContext?: Fields, hostCapabilities?: Fields) => Promise<void>;
  readonly calls: () => ReadonlyArray<ToolCall>;
  /** Answers a tool call: the last one, or the one at `index`. */
  readonly answer: (result: unknown, index?: number) => Promise<void>;
  readonly all: (selector: string) => ReadonlyArray<string>;
  readonly text: (selector: string) => string | undefined;
  readonly click: (selector: string) => Promise<void>;
  readonly type: (value: string) => void;
  readonly press: (key: string, target?: EventTarget | null) => Promise<void>;
  /** Opens the report of `domain` from Home. */
  readonly openSite: (domain: string) => Promise<void>;
  readonly state: () => string;
  readonly status: () => string | undefined;
}

/** Ends the view of the test before, because each view listens to the keys of the window. */
let endPrevious: () => void = () => undefined;

/** The host accepts each text for the assistant, except when `acceptsContext` is `false`. */
export const startHost = ({ acceptsContext = true } = {}): AppHost => {
  endPrevious();
  const sent: Array<Fields> = [];
  let receive: (message: unknown) => void = () => undefined;
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  startApp(config, root, {
    send: (message) => {
      sent.push(message);
      if (acceptsContext && message["method"] === "ui/update-model-context") {
        queueMicrotask(() => receive({ id: message["id"], result: {} }));
      }
    },
    listen: (listener) => {
      receive = listener;
    },
  });
  endPrevious = () => receive({ id: 999, method: "ui/resource-teardown" });
  /** The view continues after an answer in a promise. */
  const settled = async (): Promise<void> => {
    if (vi.isFakeTimers()) {
      await vi.advanceTimersByTimeAsync(0);
    } else {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  const say = async (message: Fields): Promise<void> => {
    receive(message);
    await settled();
  };
  const connect = (hostContext: Fields = {}, hostCapabilities: Fields = { openLinks: {} }) =>
    say({ id: 1, result: { hostCapabilities, hostContext } });
  const calls = (): ReadonlyArray<ToolCall> =>
    sent
      .filter((message) => message["method"] === "tools/call")
      .map((message) => {
        const params = fieldsOf(message["params"]);
        return { id: message["id"], name: params["name"], args: fieldsOf(params["arguments"]) };
      });
  const answer = (result: unknown, index = -1): Promise<void> =>
    say({ id: calls().at(index)?.id, result });
  const all = (selector: string): ReadonlyArray<string> =>
    [...root.querySelectorAll(selector)].map((node) => node.textContent ?? "");
  const text = (selector: string): string | undefined => all(selector)[0];
  const click = async (selector: string): Promise<void> => {
    root.querySelector<HTMLElement>(selector)?.click();
    await settled();
  };
  const type = (value: string): void => {
    const field = root.querySelector("input");
    if (field !== null) {
      field.value = value;
    }
  };
  const press = async (key: string, target: EventTarget | null = document.activeElement) => {
    target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await settled();
  };
  const openSite = async (domain: string): Promise<void> => {
    type(domain);
    await click(".address button");
  };
  const state = (): string => `${root.dataset["screen"]} ${root.dataset["state"]}`.trim();
  const status = (): string | undefined => text('[role="status"]');
  return {
    root,
    sent,
    say,
    connect,
    calls,
    answer,
    all,
    text,
    click,
    type,
    press,
    openSite,
    state,
    status,
  };
};
