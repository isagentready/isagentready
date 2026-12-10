// @vitest-environment happy-dom
/**
 * The copy button of a text that loads after the click. The usage event leaves on the click, the
 * clipboard gets the loaded text, and a failed load shows the failure message.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { AsyncCopyButton } from "../src/core/async-copy-button.tsx";
import { snippetCopiedEvent } from "../src/lib/usage-events.ts";

let root: Root | null = null;

/** The unhandled rejections of the test process. A copy must handle each rejection. */
const unhandled: Array<unknown> = [];
const onUnhandled = (reason: unknown): void => {
  unhandled.push(reason);
};

beforeEach(() => {
  unhandled.length = 0;
  process.on("unhandledRejection", onUnhandled);
});

afterEach(() => {
  process.off("unhandledRejection", onUnhandled);
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  Reflect.deleteProperty(navigator, "clipboard");
});

const render = (load: () => Promise<string>): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    root = createRoot(container);
    root.render(
      <AsyncCopyButton load={load} snippet="report-prompt" success="Copied" failure="Failed">
        Copy the prompt
      </AsyncCopyButton>,
    );
  });
  return container;
};

const button = (container: HTMLElement): HTMLButtonElement =>
  container.querySelector("button") ?? expect.unreachable("the button is missing");

const status = (container: HTMLElement): string =>
  container.querySelector("[role='status']")?.textContent ?? "";

/** Waits long enough for the runtime to report an unhandled rejection. */
const drain = (): Promise<void> =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

/** A clipboard with `writeText` only, as in a browser without `ClipboardItem` support. */
const textClipboard = (): Array<string> => {
  const written: Array<string> = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) => {
        written.push(text);
        return Promise.resolve();
      },
    },
  });
  return written;
};

const settle = (): Promise<void> =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

describe("AsyncCopyButton", () => {
  it("dispatches the usage event on the click, before the text loads", () => {
    textClipboard();
    const details: Array<unknown> = [];
    document.addEventListener(snippetCopiedEvent, (event) => {
      details.push(event instanceof CustomEvent ? event.detail : null);
    });
    const container = render(() => new Promise<string>(() => undefined));
    act(() => button(container).click());
    expect(details).toEqual([{ snippet: "report-prompt", row: undefined }]);
  });

  it("copies the loaded text and announces the copy", async () => {
    const written = textClipboard();
    const container = render(() => Promise.resolve("the prompt"));
    act(() => button(container).click());
    await settle();
    expect(written).toEqual(["the prompt"]);
    expect(status(container)).toBe("Copied");
  });

  it("announces the failure when the text does not load", async () => {
    const written = textClipboard();
    const container = render(() => Promise.reject(new Error("offline")));
    act(() => button(container).click());
    await settle();
    expect(written).toEqual([]);
    expect(status(container)).toBe("Failed");
  });

  it("handles a failed load when the browser has no clipboard", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    const container = render(() => Promise.reject(new Error("prompt offline")));
    act(() => button(container).click());
    await drain();
    expect(status(container)).toBe("Failed");
    expect(unhandled).toEqual([]);
  });

  it("handles a failed load when the browser denies the write before it reads the text", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: () => Promise.reject(new Error("denied")),
        write: () => Promise.reject(new Error("denied")),
      },
    });
    const container = render(() => Promise.reject(new Error("prompt offline")));
    act(() => button(container).click());
    await drain();
    expect(status(container)).toBe("Failed");
    expect(unhandled).toEqual([]);
  });

  it("starts the clipboard write in the click when the browser has ClipboardItem", async () => {
    const items: Array<ClipboardItem> = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: () => Promise.reject(new Error("the click is over")),
        write: (data: ReadonlyArray<ClipboardItem>) => {
          items.push(...data);
          return Promise.resolve();
        },
      },
    });
    let finish: (text: string) => void = () => undefined;
    const loading = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const container = render(() => loading);
    act(() => button(container).click());
    // The write started before the text loaded.
    expect(items).toHaveLength(1);
    finish("the prompt");
    await settle();
    const blob = await items[0]?.getType("text/plain");
    expect(await blob?.text()).toBe("the prompt");
    expect(status(container)).toBe("Copied");
  });
});
