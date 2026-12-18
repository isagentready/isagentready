// @vitest-environment happy-dom
/** The components of the result view of report contract 4.0. They have no Phoenix source. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { BotProtectionNote } from "../src/features/bot-protection-note.tsx";
import { FixStepList } from "../src/features/fix-step-list.tsx";
import { GradeScale } from "../src/features/grade-scale.tsx";
import { ProfileFilter } from "../src/features/profile-filter.tsx";
import { RobotsGroupCard } from "../src/features/robots-group-card.tsx";
import { JourneyStrip } from "../src/features/journey-strip.tsx";
import { NextFixCard } from "../src/features/next-fix-card.tsx";
import { RecommendationCard } from "../src/features/recommendation-card.tsx";
import { ScoreComposition } from "../src/features/score-composition.tsx";
import { StageStrip, stageTone } from "../src/features/stage-strip.tsx";
import {
  blockedJourney,
  compositionText,
  gradeBands202701,
  gradeCComposition,
  fixEstimate,
  fixVerification,
  gradeLabel,
  profileOptions,
  scoredComposition,
  scoredJourney,
} from "../stories/next/fixtures.ts";

const parse = (html: string): Document => new DOMParser().parseFromString(html, "text/html");

describe("JourneyStrip", () => {
  const doc = parse(
    renderToStaticMarkup(<JourneyStrip label="Agent journey" steps={scoredJourney} />),
  );

  it("is a named ordered list with one item per step", () => {
    const list = doc.querySelector("ol");
    expect(list?.getAttribute("aria-label")).toBe("Agent journey");
    expect(doc.querySelectorAll("[data-journey-step]")).toHaveLength(4);
    const texts = (selector: string): ReadonlyArray<string | null> =>
      [...doc.querySelectorAll(`[data-journey-step] ${selector}`)].map((item) => item.textContent);
    expect(texts("[data-step-label]")).toEqual(["Get in", "Find", "Read", "Act"]);
    expect(texts("[data-value]")).toEqual(["Passed", "35 / 35 pts", "35 / 35 pts", "26 / 30 pts"]);
  });

  it("stacks full-width cards on a phone and puts them in a row from the large breakpoint", () => {
    const list = doc.querySelector("ol");
    expect(list?.className).toContain("flex-col");
    expect(list?.className).toContain("lg:flex-row");
    // The arrows are decoration: assistive technology counts only the steps.
    const arrows = [...doc.querySelectorAll("ol > li:not([data-journey-step])")];
    expect(arrows).toHaveLength(3);
    for (const arrow of arrows) expect(arrow.getAttribute("aria-hidden")).toBe("true");
  });

  it("shows what the scan found in a step, and no empty line without a detail", () => {
    const find = doc.querySelector('[data-journey-step="find"]');
    expect(find?.textContent).toBe("FindAll checks passed35 / 35 pts");
    const bare = parse(
      renderToStaticMarkup(<JourneyStrip label="Agent journey" steps={blockedJourney} />),
    );
    expect(bare.querySelector('[data-journey-step="find"]')?.textContent).toBe("FindNot reached");
  });

  it("marks a failed gate and the steps that the scan did not reach", () => {
    const blocked = parse(
      renderToStaticMarkup(<JourneyStrip label="Agent journey" steps={blockedJourney} />),
    );
    expect(blocked.querySelector('[data-journey-step="gate"]')?.getAttribute("data-state")).toBe(
      "failed",
    );
    const notReached = [...blocked.querySelectorAll('[data-state="not_reached"]')];
    expect(notReached).toHaveLength(3);
    for (const step of notReached) expect(step.className).toContain("border-dashed");
  });
});

describe("ScoreComposition", () => {
  it("holds the values in a captioned table with visible headers, unified /100 scores and stacked mobile rows", () => {
    const doc = parse(
      renderToStaticMarkup(<ScoreComposition groups={scoredComposition} {...compositionText} />),
    );
    expect(doc.querySelector("caption")?.textContent).toBe(compositionText.caption);
    expect(doc.querySelector("thead")?.className).toContain("sm:not-sr-only");
    expect(doc.querySelectorAll('th[scope="row"]')).toHaveLength(4);
    expect(doc.querySelectorAll('th[scope="rowgroup"]')).toHaveLength(3);
    expect(doc.querySelector("[data-composition-bar]")?.getAttribute("aria-hidden")).toBe("true");
    const agent = doc.querySelector('[data-composition-category="agent_interfaces"]');
    expect(agent).not.toBeNull();
    if (agent === null) return;
    expect(agent.textContent).toContain("70/100");
    expect(agent.textContent).toContain("· C");
    expect(agent.textContent).not.toContain("70%");
    expect(agent.textContent).toContain(compositionText.headers.lost);
    const lost = agent.querySelector(".text-error");
    expect(lost?.textContent).toBe("-4.5 pts");
    expect(lost?.className).not.toContain("font-mono");
    expect(agent.className).toContain("grid-cols-1");
    expect(agent.className).toContain("sm:table-row");
  });

  it("leaves a category that does not apply out of the bar and shows it without a score", () => {
    const doc = parse(
      renderToStaticMarkup(<ScoreComposition groups={gradeCComposition} {...compositionText} />),
    );
    const agent = doc.querySelector('[data-composition-category="agent_interfaces"]');
    expect(agent?.textContent).toContain("n/a");
    expect(agent?.textContent).toContain("Not applicable");
    expect(doc.querySelector("[data-composition-bar]")?.textContent).not.toContain(
      "Agent interfaces",
    );
    const act = [...doc.querySelectorAll("[data-composition-bar] > div")].at(-1);
    expect(act?.getAttribute("style")).toContain("width:18%");
    expect(agent?.querySelector("td")?.textContent).toContain("n/a");
    expect(doc.body.innerHTML).not.toContain("text-[11px]");
    expect(doc.body.innerHTML).not.toContain("text-base-content/60");
  });

  it("shows a step label complete or not at all, and names each step icon in the table", () => {
    const doc = parse(
      renderToStaticMarkup(<ScoreComposition groups={gradeCComposition} {...compositionText} />),
    );
    const steps = [...doc.querySelectorAll("[data-composition-step]")];
    expect(steps).toHaveLength(3);
    for (const step of steps) {
      // One line of fixed height that clips the rest: a label that does not fit
      // next to the icon wraps to the second line and is hidden, never cut.
      expect(step.className).toContain("flex-wrap");
      expect(step.className).toContain("h-4");
      expect(step.className).toContain("leading-4");
      expect(step.className).toContain("overflow-hidden");
      expect(step.className).not.toContain("truncate");
      const label = step.querySelector("[data-composition-step-label]");
      expect(label?.className).toContain("whitespace-nowrap");
      expect(label?.className).not.toContain("truncate");
      // In a forced colors mode, the icon is the only mark of a narrow step. It is a `ph-` icon,
      // and the icon plugin keeps each `ph-` icon visible (see `styles.test.ts`).
      expect(step.firstElementChild?.className).toMatch(/\bph-[\w-]+/);
    }
    expect(
      steps.map((step) => step.querySelector("[data-composition-step-label]")?.textContent),
    ).toEqual(gradeCComposition.map((group) => group.label));
    // The table repeats the step icon next to the step name, so an icon alone in the bar keeps a name.
    const headings = [...doc.querySelectorAll('th[scope="rowgroup"]')];
    expect(headings.map((heading) => heading.textContent)).toEqual(
      gradeCComposition.map((group) => group.label),
    );
    headings.forEach((heading, index) => {
      const icon = heading.querySelector('[aria-hidden="true"]');
      expect(icon?.className).toContain(gradeCComposition[index]?.icon);
    });
  });
});

describe("GradeScale", () => {
  it("marks the score, and gives the active grade a taller bar and a stronger letter", () => {
    const doc = parse(
      renderToStaticMarkup(<GradeScale bands={gradeBands202701} score={69} label={gradeLabel} />),
    );
    expect(doc.querySelector(".sr-only")?.textContent).toBe(gradeLabel);
    const marker = doc.querySelector("[data-grade-marker]");
    expect(marker?.textContent).toBe("69");
    expect(marker?.getAttribute("style")).toContain("69%");
    const active = doc.querySelector('[data-grade-band="C"]');
    const inactive = doc.querySelector('[data-grade-band="B"]');
    expect(active?.className).toContain("bg-score-mid");
    expect(active?.className).toContain("h-3");
    expect(inactive?.className).toContain("h-2");
    expect(active?.nextElementSibling?.className).toContain("text-base-content");
    expect(inactive?.nextElementSibling?.className).toContain("text-muted");
  });

  it("shows the limits of the bands from low to high, and no marker without a score", () => {
    const doc = parse(
      renderToStaticMarkup(<GradeScale bands={gradeBands202701} score={null} label={gradeLabel} />),
    );
    expect(
      [...doc.querySelectorAll("[data-grade-band]")].map((band) =>
        band.getAttribute("data-grade-band"),
      ),
    ).toEqual(["F", "D", "C", "B", "A"]);
    expect([...doc.querySelectorAll(".absolute")].map((tick) => tick.textContent)).toEqual([
      "0",
      "40",
      "60",
      "75",
      "90",
      "100",
    ]);
    expect(doc.querySelector("[data-grade-marker]")).toBeNull();
  });
});

describe("BotProtectionNote", () => {
  it("names the protection, the kind of the answer and the source", () => {
    const doc = parse(
      renderToStaticMarkup(
        <BotProtectionNote
          title="DataDome answered for example.com"
          kind="bot challenge"
          text="This site uses DataDome bot protection."
          source="Found in the response headers."
        />,
      ),
    );
    const note = doc.querySelector("[data-bot-protection]");
    expect(note?.querySelector("h4")?.textContent).toBe("DataDome answered for example.com");
    expect(note?.textContent).toContain("bot challenge");
    expect(note?.querySelector("p")?.textContent).toBe(
      "This site uses DataDome bot protection. Found in the response headers.",
    );
  });
});

describe("NextFixCard", () => {
  it("shows the score now and after the fix only with an estimate", () => {
    const withEstimate = parse(
      renderToStaticMarkup(
        <NextFixCard
          title="Live MCP verification"
          priority="high"
          context="Agent interfaces"
          description={["Answer the discovery request."]}
          code={null}
          estimate={fixEstimate}
          verification={null}
        />,
      ),
    );
    expect(withEstimate.querySelector("h3")?.textContent).toBe("Live MCP verification");
    const change = withEstimate.querySelector("[data-score-change]");
    expect(change?.textContent).toContain("Now 69");
    expect(change?.textContent).toContain("After the fix 87");
    expect(change?.textContent).toContain("Grade C → B");
    expect(change?.textContent).toContain("23 → 41 / 41");
    const without = parse(
      renderToStaticMarkup(
        <NextFixCard
          title="Headings"
          priority="medium"
          context={null}
          description={[]}
          code={null}
          estimate={null}
          verification={null}
        />,
      ),
    );
    expect(without.body.textContent).not.toContain("After the fix");
    expect(without.querySelector("[data-verify]")).toBeNull();
  });

  it("shows the verification command with a copy button, and the rescan action next to it", () => {
    const doc = parse(
      renderToStaticMarkup(
        <NextFixCard
          title="Headings"
          priority="medium"
          context={null}
          description={[]}
          code={null}
          estimate={null}
          verification={fixVerification}
          rescan={<button type="submit">Rescan</button>}
        />,
      ),
    );
    const panel = doc.querySelector("[data-verify]");
    expect(panel?.querySelector("pre code")?.textContent).toBe(fixVerification.command);
    expect(panel?.querySelector("[data-copy-text]")?.getAttribute("data-copy-text")).toBe(
      fixVerification.command,
    );
    expect(panel?.textContent).toContain("Expected: no Disallow: / rule applies to GPTBot.");
    expect(panel?.querySelector('button[type="submit"]')?.textContent).toBe("Rescan");
  });

  it("turns URLs in the description into clickable links", () => {
    const doc = parse(
      renderToStaticMarkup(
        <NextFixCard
          title="Headings"
          priority="medium"
          context="Readable content"
          description={["See https://web.dev/articles/headings for guidance."]}
          code={null}
          estimate={null}
          verification={null}
        />,
      ),
    );
    const link = doc.querySelector<HTMLAnchorElement>(
      'a[href="https://web.dev/articles/headings"]',
    );
    expect(link?.textContent).toBe("web.dev/articles/headings");
  });
});

describe("StageStrip", () => {
  it("shows counts that the caller grouped in place of the checkpoint stages", () => {
    const doc = parse(
      renderToStaticMarkup(
        <StageStrip
          checkpoints={[]}
          counts={[
            { stage: "find", passed: 2, total: 3, tone: "warning" },
            { stage: "read", passed: 5, total: 9, tone: "warning" },
            { stage: "act", passed: 6, total: 6, tone: "success" },
          ]}
        />,
      ),
    );
    expect([...doc.querySelectorAll("dd")].map((value) => value.textContent?.slice(0, 3))).toEqual([
      "2/3",
      "5/9",
      "6/6",
    ]);
  });

  it("uses at least 65 percent foreground contrast for an unassessed neutral stage", () => {
    const html = renderToStaticMarkup(
      <StageStrip
        checkpoints={[]}
        counts={[{ stage: "act", passed: 0, total: 0, tone: "neutral" }]}
      />,
    );
    expect(html).toContain("text-base-content/65");
    expect(html).not.toContain("text-base-content/55");
  });

  it("uses success tone for stage pass rates of 75 percent and above", () => {
    expect(stageTone(4, 5)).toBe("success");
    expect(stageTone(9, 11)).toBe("success");
    expect(stageTone(3, 4)).toBe("success");
    expect(stageTone(2, 3)).toBe("warning");
    expect(stageTone(1, 2)).toBe("warning");
    expect(stageTone(1, 3)).toBe("error");
    expect(stageTone(0, 0)).toBe("neutral");
  });
});

describe("RecommendationCard", () => {
  it("keeps the h5 title of Phoenix and takes the heading level of a page outline", () => {
    expect(renderToStaticMarkup(<RecommendationCard title="Fix" />)).toContain("<h5");
    const nested = renderToStaticMarkup(<RecommendationCard title="Fix" headingLevel="h4" />);
    expect(nested).toContain("<h4");
    expect(nested).not.toContain("<h5");
  });
});

describe("ProfileFilter", () => {
  it("names the group and disables a profile without a score", () => {
    const doc = parse(
      renderToStaticMarkup(
        <ProfileFilter
          label="Filter by profile"
          profiles={profileOptions}
          active="ai_search_visibility"
          onSelect={() => undefined}
        />,
      ),
    );
    expect(doc.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe(
      "Filter by profile",
    );
    expect(
      doc.querySelector('[data-profile-lens="ai_search_visibility"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      doc.querySelector('[data-profile-lens="api_tool_readiness"]')?.hasAttribute("disabled"),
    ).toBe(true);
  });

  it("selects a profile, and removes the filter when the pressed button is pressed again", () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    const calls: Array<string | null> = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const press = (id: string): void =>
      act(() => {
        container.querySelector<HTMLButtonElement>(`[data-profile-lens="${id}"]`)?.click();
      });
    act(() =>
      root.render(
        <ProfileFilter
          label="Filter"
          profiles={profileOptions}
          active="ai_search_visibility"
          onSelect={(value) => calls.push(value)}
        />,
      ),
    );
    press("browser_agent_usability");
    press("ai_search_visibility");
    press("api_tool_readiness");
    expect(calls).toEqual(["browser_agent_usability", null]);
    act(() => root.unmount());
    container.remove();
  });
});

describe("RobotsGroupCard", () => {
  it("shows the user agent, the crawlers and each rule with its directive", () => {
    const doc = parse(
      renderToStaticMarkup(
        <RobotsGroupCard
          title="Wildcard group"
          subtitle="1 AI crawler follows it"
          userAgent="*"
          agents="AI crawlers: GPTBot"
          directives={[{ directive: "disallow", path: "/checkout/" }]}
          ruleCount="2 rules"
          noGroup="No group."
          truncated="More rules."
        />,
      ),
    );
    expect(doc.querySelector("h3")?.textContent).toBe("Wildcard group");
    expect([...doc.querySelectorAll("pre code > span")].map((line) => line.textContent)).toEqual([
      "User-agent: *",
      "Disallow: /checkout/",
    ]);
    expect(doc.body.textContent).toContain("AI crawlers: GPTBot");
    expect(doc.body.textContent).toContain("2 rules");
    expect(doc.body.textContent).toContain("More rules.");
  });

  it("explains a group that does not exist instead of listing rules", () => {
    const doc = parse(
      renderToStaticMarkup(
        <RobotsGroupCard
          title="No group"
          subtitle="1 AI crawler"
          userAgent={null}
          agents="AI crawlers: X"
          directives={[]}
          ruleCount="0 rules"
          noGroup="No rules apply."
          truncated={null}
        />,
      ),
    );
    expect(doc.querySelector("pre")).toBeNull();
    expect(doc.body.textContent).toContain("No rules apply.");
    expect(doc.body.textContent).not.toContain("0 rules");
  });
});

describe("FixStepList", () => {
  it("puts the prose of a step above its code block, with the kind as title and a copy button", () => {
    const doc = parse(
      renderToStaticMarkup(
        <FixStepList
          steps={[
            { order: 1, action: "Find the rules.", code: null },
            {
              order: 2,
              action: "Add an Allow group.",
              code: {
                code: "User-agent: GPTBot\nAllow: /",
                title: "robots.txt",
                language: "plain",
              },
            },
          ]}
        />,
      ),
    );
    const steps = doc.querySelectorAll("ol > li");
    expect(steps).toHaveLength(2);
    expect(steps[0]?.querySelector(".code-block")).toBeNull();
    const block = steps[1]?.querySelector(".code-block");
    expect(steps[1]?.querySelector("p")?.textContent).toBe("Add an Allow group.");
    expect(block?.textContent).toContain("robots.txt");
    expect(block?.querySelector("pre code")?.textContent).toBe("User-agent: GPTBot\nAllow: /");
    expect(block?.querySelector("button")).not.toBeNull();
    expect(block?.textContent).not.toContain("plain");
  });
});
