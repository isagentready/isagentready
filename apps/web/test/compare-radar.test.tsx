// @vitest-environment happy-dom
import type { CompareResult, Segment, SideResult } from "@isagentready/rankings-page/compare-model";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { CompareLoadView } from "../src/pages/compare-page.tsx";
import { defaultShellConfig } from "../src/shell/context.ts";

const segment = (target: string, value: number): Segment => ({
  target,
  value,
  color: "search",
  weight: 15,
  label: target,
});

/** A side of methodology 2027-01: it has a headline outcome. */
const side = (domain: string, segments: ReadonlyArray<Segment>): SideResult => ({
  domain,
  score: 75,
  grade: "B",
  methodologyVersion: "2027-01",
  outcome: "scored",
  stages: [],
  waf: null,
  segments,
});

/** A side of a stored scan of an older methodology: no headline outcome. */
const olderSide = (domain: string, segments: ReadonlyArray<Segment>): SideResult => ({
  domain,
  score: 75,
  grade: "B",
  methodologyVersion: "2026-10-30",
  stages: [],
  waf: null,
  segments,
});

const mount = (onTestFinished: (fn: () => void) => void) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  return {
    container,
    render: (pair: CompareResult) =>
      act(() =>
        root.render(
          <CompareLoadView
            context={{ locale: "en", shell: defaultShellConfig }}
            loaded={{ kind: "view", view: pair }}
          />,
        ),
      ),
  };
};

const pair = (a: SideResult, b: SideResult, methodologyVersion: string): CompareResult => ({
  state: "compare",
  comparable: true,
  reason: null,
  methodologyVersion,
  wins: { a: 1, b: 0, tied: 0 },
  categories: [
    {
      id: "access_discovery",
      slug: "access-discovery",
      label: "Access and discovery",
      weight: 35,
      a: 90,
      b: 80,
      checkpoints: [],
    },
  ],
  profiles: [],
  a,
  b,
});

it("shows no radar and no view switch for a comparison of methodology 2027-01", ({
  onTestFinished,
}) => {
  const { container, render } = mount(onTestFinished);
  render(
    pair(
      side("left.example", [segment("Access", 90), segment("Content", 80), segment("Act", 70)]),
      side("right.example", [segment("Access", 80), segment("Content", 70), segment("Act", 60)]),
      "2027-01",
    ),
  );
  expect(container.querySelector('[role="tab"][data-value="radar"]')).toBeNull();
  expect(container.querySelector("#compare-result-tabs")).toBeNull();
  expect(container.textContent).not.toContain("Radar");
  // The category view stays, without a tab panel around it.
  const results = container.querySelector("#compare-results");
  expect(results?.textContent).toContain("Access and discovery");
  expect(results?.querySelector('[role="tabpanel"]')).toBeNull();
  // A heading names the category list, as the "Categories" tab did.
  expect(results?.querySelector("h2")?.textContent).toBe("Categories");
  expect(results?.getAttribute("aria-labelledby")).toBe(results?.querySelector("h2")?.id);
});

it("keeps the radar of an older comparison, matches its axes and explains a pair with fewer than three", async ({
  onTestFinished,
}) => {
  const { container, render } = mount(onTestFinished);
  const view = pair(
    olderSide("left.example", [
      segment("Access", 100),
      segment("Content", 80),
      segment("Interaction", 60),
    ]),
    olderSide("right.example", [
      segment("Content", 70),
      segment("Interaction", 50),
      segment("Access", 0),
    ]),
    "2026-10-30",
  );
  render(view);
  act(() =>
    container.querySelector<HTMLButtonElement>('[role="tab"][data-value="radar"]')?.click(),
  );
  await vi.dynamicImportSettled();
  expect(container.querySelector("#compare-radar svg")?.textContent).toContain(
    "\u25CF\u2009100%\u25CF\u20090%",
  );
  render({
    ...view,
    b: olderSide("right.example", [
      segment("APIs", 100),
      segment("Content", 70),
      segment("Access", 0),
    ]),
  });
  expect(container.querySelector("#compare-radar")).toBeNull();
  expect(container.querySelector('[role="tabpanel"]:not([hidden])')?.textContent).toContain(
    "A radar chart requires three categories with a score for both sites.",
  );
});
