// @vitest-environment happy-dom
/**
 * A copy button tells a screen reader the result of a copy. The accessible name of the button does
 * not change, so a live region directly after the button holds the message.
 */
import { overwriteGetLocale } from "@isagentready/i18n";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { CodeBlock } from "../src/atoms/code-block.tsx";
import { CopyButton } from "../src/atoms/copy-button.tsx";
import { CommandBlock } from "../src/features/command-block.tsx";
import { NextFixCard } from "../src/features/next-fix-card.tsx";
import { DevToolsCard } from "../src/features/platform-install.tsx";
import { ShareButtons } from "../src/features/share-buttons.tsx";
import { CopyAction, CopyStatus } from "../src/monitoring/copy-action.tsx";

const platforms = [{ id: "claude-code", label: "Claude Code", command: "example command" }];

const surfaces: Readonly<Record<string, () => ReactElement>> = {
  "copy button": () => <CopyButton text="example" />,
  "copy button with a word": () => <CopyButton text="example" withText />,
  "code block": () => <CodeBlock code="example" language="json" />,
  "command block": () => <CommandBlock command="example" />,
  "share buttons": () => <ShareButtons url="https://example.com" title="Example" />,
  "install commands": () => <DevToolsCard mcpPlatforms={platforms} skillPlatforms={platforms} />,
  "next fix": () => (
    <NextFixCard
      title="Example"
      priority="high"
      context={null}
      description={[]}
      code={null}
      estimate={null}
      verification={{ command: "example", note: null }}
    />
  ),
};

let root: Root | null = null;

const render = (element: ReactElement): HTMLButtonElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  return (
    container.querySelector<HTMLButtonElement>("button[data-copy-text]") ??
    expect.unreachable("the copy button is missing")
  );
};

const clipboard = (writeText: () => Promise<void>): void => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
};

const click = (button: HTMLButtonElement): Promise<void> =>
  act(async () => {
    button.click();
    await vi.advanceTimersByTimeAsync(0);
  });

/** The texts of all live regions that are not empty. */
const announced = (): ReadonlyArray<string> =>
  [...document.querySelectorAll("[role='status'], [role='alert']")]
    .map((region) => region.textContent ?? "")
    .filter((text) => text !== "");

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  Reflect.deleteProperty(navigator, "clipboard");
  overwriteGetLocale(() => "en");
  vi.useRealTimers();
});

describe("the message of a copy button", () => {
  it.each(Object.keys(surfaces))("announces a copy one time: %s", async (name) => {
    clipboard(() => Promise.resolve());
    const button = render(surfaces[name]?.() ?? expect.unreachable("no surface"));
    const label = button.getAttribute("aria-label");
    // The region is in the page before the copy. A screen reader can miss a new region.
    expect(button.nextElementSibling?.getAttribute("role")).toBe("status");
    expect(announced()).toEqual([]);
    await click(button);
    expect(announced()).toEqual([
      name === "command block" || name === "next fix" ? "Command copied" : "Copied",
    ]);
    expect(button.getAttribute("aria-label")).toBe(label);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(announced()).toEqual([]);
  });

  it("announces a failed copy in the language of the page", async () => {
    overwriteGetLocale(() => "nl");
    clipboard(() => Promise.reject(new Error("denied")));
    await click(render(<CopyButton text="example" />));
    expect(announced()).toEqual(["Kopiëren is niet gelukt"]);
  });

  it("announces a failed copy one time next to a visible error", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    await click(
      render(
        <div data-copy-feedback="">
          <CopyAction value="example" copied="Copied" success="Copied" failure="Not copied">
            Copy
          </CopyAction>
          <CopyStatus />
        </div>,
      ),
    );
    expect(announced()).toEqual(["Not copied"]);
    const error = document.querySelector("[data-copy-error]");
    expect(error?.textContent).toBe("Not copied");
    expect(error?.classList.contains("hidden")).toBe(false);
  });

  it("gives each of two buttons in one group its own message", async () => {
    clipboard(() => Promise.resolve());
    const button = render(
      <div data-copy-feedback="">
        <CopyButton text="first" />
        <CopyButton text="second" />
      </div>,
    );
    const second = document.querySelectorAll("button")[1] ?? expect.unreachable("no button");
    await click(second);
    expect(button.nextElementSibling?.textContent).toBe("");
    expect(second.nextElementSibling?.textContent).toBe("Copied");
  });
});
