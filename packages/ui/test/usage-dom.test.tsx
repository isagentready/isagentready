// @vitest-environment happy-dom
/**
 * The usage events of the real copy and tab behaviours in a DOM. The copy event leaves on the
 * click, before the clipboard write. A click on the current tab sends no tab event.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { DevToolsCard, type Platform } from "../src/features/platform-install.tsx";
import { copyToClipboard } from "../src/hooks/copy-to-clipboard.ts";
import { platformTabs } from "../src/hooks/platform-tabs.ts";
import { installTabSelectedEvent, snippetCopiedEvent } from "../src/lib/usage-events.ts";

const scan: ReadonlyArray<Platform> = [
  { id: "claude", label: "Claude Code", command: "claude mcp add x" },
  { id: "codex", label: "Codex", command: "codex mcp add x" },
];
const fix: ReadonlyArray<Platform> = [{ id: "copilot", label: "Copilot", command: "gh skills x" }];

type Recorded = { readonly name: string; readonly detail: unknown };

const record = (): Array<Recorded> => {
  const events: Array<Recorded> = [];
  for (const name of [snippetCopiedEvent, installTabSelectedEvent]) {
    document.addEventListener(name, (event) => {
      events.push({ name, detail: event instanceof CustomEvent ? event.detail : null });
    });
  }
  return events;
};

const mount = (): HTMLElement => {
  document.body.innerHTML = renderToStaticMarkup(
    <DevToolsCard mcpPlatforms={scan} skillPlatforms={fix} />,
  );
  const group = document.getElementById("mcp-platforms-hero");
  return group ?? expect.unreachable("the scan row is missing");
};

const cleanups: Array<() => void> = [];

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  document.body.innerHTML = "";
});

describe("usage events in the DOM", () => {
  it("dispatches the copy event on the click, before the clipboard write ends", () => {
    const events = record();
    const group = mount();
    // The write never ends: the event must not wait for it.
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => new Promise<void>(() => undefined) },
    });
    const button = group.querySelector<HTMLElement>("[data-copy-snippet='claude']");
    if (button === null) {
      expect.unreachable("the copy button of the first tool is missing");
    }
    cleanups.push(copyToClipboard(button));
    button.click();
    expect(events).toEqual([
      { name: snippetCopiedEvent, detail: { snippet: "claude", row: "scan" } },
    ]);
  });

  it("dispatches a tab event only when the tab changes", () => {
    const events = record();
    const group = mount();
    cleanups.push(platformTabs(group));
    const tab = (id: string): HTMLElement =>
      group.querySelector<HTMLElement>(`[role='tab'][data-value='${id}']`) ??
      expect.unreachable(`the ${id} tab is missing`);
    tab("claude").click();
    tab("codex").click();
    tab("codex").click();
    expect(events).toEqual([
      { name: installTabSelectedEvent, detail: { tool: "codex", row: "scan" } },
    ]);
  });
});
