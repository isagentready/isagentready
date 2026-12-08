// @vitest-environment happy-dom
/**
 * The prompt copy of a public report sends a usage event with a fixed id. The prompt holds the
 * scanned domain, so the event must never carry its text.
 */
import { buildScanPage } from "@isagentready/scan-page/build";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { dependencies } from "../../../packages/scan-page/test/dependencies.ts";
import { currentScan, pageInput } from "../../../packages/scan-page/test/fixtures.ts";
import { ExportSection } from "../src/pages/scan/export-section.tsx";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("../src/pages/scan/server-functions.ts", () => ({
  // The load never ends: the event must not wait for the prompt or the clipboard.
  loadScanExport: () => new Promise(() => undefined),
}));

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

describe("the prompt copy of a report", () => {
  it("dispatches the report-prompt usage event on the click", () => {
    const model = buildScanPage(dependencies, pageInput(currentScan()));
    if (model.kind !== "scan") {
      expect.unreachable("expected a scan page");
    }
    const details: Array<unknown> = [];
    document.addEventListener("iar:snippet-copied", (event) => {
      details.push(event instanceof CustomEvent ? event.detail : null);
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      root = createRoot(container);
      root.render(<ExportSection page={model} locale="en" site="isagentready" />);
    });
    const button = [...container.querySelectorAll("button")].find((item) =>
      item.textContent.includes("Copy the prompt"),
    );
    if (button === undefined) {
      expect.unreachable("the copy button is missing");
    }
    act(() => button.click());
    expect(details).toEqual([{ snippet: "report-prompt", row: undefined }]);
  });
});
