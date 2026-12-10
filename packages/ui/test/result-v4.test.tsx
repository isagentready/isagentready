// @vitest-environment happy-dom
/** The components of the result view of report contract 4.0. They have no Phoenix source. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { BotProtectionNote } from "../src/features/bot-protection-note.tsx";
import { FactList } from "../src/features/fact-list.tsx";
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
  gateFacts,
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
    expect(doc.querySelectorAll("li")).toHaveLength(4);
    const texts = (selector: string): ReadonlyArray<string | null> =>
      [...doc.querySelectorAll(`[data-journey-step] ${selector}`)].map((item) => item.textContent);
    expect(texts("[data-step-label]")).toEqual(["Get in", "Find", "Read", "Act"]);
    expect(texts('[data-value="wide"]')).toEqual(["passed", "100", "100", "100 · 70"]);
  });

  it("stacks full-width rows on a phone and puts the steps in a row from the small breakpoint", () => {
    const list = doc.querySelector("ol");
    expect(list?.className).toContain("flex-col");
    expect(list?.className).toContain("sm:flex-row");
    // Size containment only on a phone: from the small breakpoint a step sizes to its content.
    const step = doc.querySelector('[data-journey-step="find"]');
    expect(step?.className.split(" ")).toContain("max-sm:@container");
    expect(step?.className.split(" ")).not.toContain("@container");
    const row = doc.querySelector('[data-journey-step="find"] [data-journey-row]');
    expect(row?.className).toContain("w-full");
    expect(row?.className).toContain("min-h-11");
    expect(row?.className).toContain("sm:w-auto");
    expect(doc.querySelectorAll(".ph-caret-down-bold.sm\\:hidden")).toHaveLength(3);
    expect(doc.querySelectorAll(".ph-caret-right-bold.hidden.sm\\:block")).toHaveLength(3);
  });

  it("colors the value of a scored step, and its phone row, with the band of its score", () => {
    const act = doc.querySelector('[data-journey-step="act"] .tabular-nums');
    expect(act?.className).toContain("text-warning");
    expect(doc.querySelector('[data-journey-step="act"] [data-journey-row]')?.className).toContain(
      "bg-warning/10",
    );
  });

  it("shows the phone row the compact value, or the category names when the row is wide enough", () => {
    expect(
      doc.querySelector('[data-journey-step="find"] [data-value="compact"]')?.textContent,
    ).toBe("100 · A");
    const act = doc.querySelector('[data-journey-step="act"]');
    expect(act?.querySelector('[data-value="detail"]')?.textContent).toBe(
      "Interaction 100 · Agent interfaces 70",
    );
    expect(act?.querySelector('[data-value="compact"]')?.textContent).toBe("100 · 70");
  });

  it("marks a failed gate and the steps that the scan did not reach", () => {
    const blocked = parse(
      renderToStaticMarkup(<JourneyStrip label="Agent journey" steps={blockedJourney} />),
    );
    expect(blocked.querySelector('[data-journey-step="gate"]')?.getAttribute("data-state")).toBe(
      "failed",
    );
    expect(blocked.querySelectorAll('[data-state="not_reached"]')).toHaveLength(3);
    expect(
      blocked.querySelector('[data-state="not_reached"] [data-journey-row]')?.className,
    ).toContain("border-dashed");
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
      // In a forced colors mode, the icon is the only mark of a narrow step, so it keeps its paint.
      expect(step.firstElementChild?.className).toContain("forced-colors:forced-color-adjust-none");
      expect(step.firstElementChild?.className).toContain("forced-colors:text-[CanvasText]");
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
      expect(icon?.className).toContain("forced-colors:forced-color-adjust-none");
    });
  });
});

describe("GradeScale", () => {
  it("marks the score and keeps accessible band contrast for inactive segments", () => {
    const doc = parse(
      renderToStaticMarkup(<GradeScale bands={gradeBands202701} score={69} label={gradeLabel} />),
    );
    expect(doc.querySelector(".sr-only")?.textContent).toBe(gradeLabel);
    expect(doc.querySelector("[data-grade-marker]")?.getAttribute("style")).toContain("left:68.81");
    const active = doc.querySelector('[data-grade-band="C"]');
    const inactive = doc.querySelector('[data-grade-band="B"]');
    expect(active?.className).toContain("bg-warning");
    expect(active?.className).toContain("h-2.5");
    expect(inactive?.className).toContain("bg-success/65");
    expect(inactive?.className).not.toContain("opacity-25");
  });

  it("shows only the label of the active band when compact, and no marker without a score", () => {
    const compact = parse(
      renderToStaticMarkup(
        <GradeScale bands={gradeBands202701} score={96} label={gradeLabel} compact />,
      ),
    );
    expect([...compact.querySelectorAll(".invisible")].map((label) => label.textContent)).toEqual([
      "F",
      "D 40+",
      "C 60+",
      "B 75+",
    ]);
    const none = parse(
      renderToStaticMarkup(<GradeScale bands={gradeBands202701} score={null} label={gradeLabel} />),
    );
    expect(none.querySelector("[data-grade-marker]")).toBeNull();
  });
});

describe("BotProtectionNote", () => {
  it("names the protection and shows its source only when one exists", () => {
    const doc = parse(
      renderToStaticMarkup(
        <BotProtectionNote
          title="Bot protection context"
          text="This site uses DataDome bot protection."
          source="Found in the response headers."
        />,
      ),
    );
    const note = doc.querySelector("[data-bot-protection]");
    expect([...(note?.querySelectorAll("p") ?? [])].map((p) => p.textContent)).toEqual([
      "Bot protection context",
      "This site uses DataDome bot protection.",
      "Found in the response headers.",
    ]);
    const bare = parse(
      renderToStaticMarkup(<BotProtectionNote title="Bot protection context" text="Protected." />),
    );
    expect(bare.querySelectorAll("p")).toHaveLength(2);
  });
});

describe("NextFixCard", () => {
  it("shows the score now and after the fix only when both exist", () => {
    const withScores = parse(
      renderToStaticMarkup(
        <NextFixCard
          eyebrow="Fix this next"
          title="Live MCP verification"
          priority="high"
          priorityLabel="High priority"
          before={{ label: "Now", value: 96 }}
          after={{ label: "After the fix", value: 100 }}
        />,
      ),
    );
    expect(withScores.querySelector("h3")?.textContent).toBe("Live MCP verification");
    expect(withScores.body.textContent).toContain("After the fix100");
    const without = parse(
      renderToStaticMarkup(
        <NextFixCard
          eyebrow="Fix this next"
          title="Headings"
          priority="medium"
          priorityLabel="Medium priority"
        />,
      ),
    );
    expect(without.body.textContent).not.toContain("After the fix");
    expect(without.querySelector("[data-next-fix-action]")).toBeNull();
  });

  it("puts the action row last, at the bottom edge of the card", () => {
    const doc = parse(
      renderToStaticMarkup(
        <NextFixCard
          eyebrow="Fix this next"
          title="Headings"
          priority="medium"
          priorityLabel="Medium priority"
          action={<p>Install the skills</p>}
        >
          <p>Steps</p>
        </NextFixCard>,
      ),
    );
    const row = doc.querySelector("article > [data-next-fix-action]");
    expect(row?.textContent).toBe("Install the skills");
    expect(doc.querySelector("article")?.lastElementChild).toBe(row);
    expect(row?.className).toContain("-mb-5");
  });

  it("turns URLs in recommendation text into clickable links", () => {
    const doc = parse(
      renderToStaticMarkup(
        <NextFixCard
          eyebrow="Fix this next"
          title="Headings"
          priority="medium"
          priorityLabel="Medium priority"
          context="Readable content"
          recommendation="See https://web.dev/articles/headings for guidance."
        />,
      ),
    );
    const link = doc.querySelector<HTMLAnchorElement>(
      'a[href="https://web.dev/articles/headings"]',
    );
    expect(link?.textContent).toBe("web.dev/articles/headings");
    expect(doc.body.innerHTML).not.toContain("text-base-content/60");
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

describe("FactList", () => {
  it("shows each state as text next to its icon", () => {
    const doc = parse(renderToStaticMarkup(<FactList facts={gateFacts} />));
    expect([...doc.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
      "HTTP bot accessibilitybot challenge",
      "robots.txtPassed",
      "AI crawler directivesPassed",
    ]);
    expect(doc.querySelector('[data-fact="gate"]')?.getAttribute("data-ok")).toBe("false");
  });
});

describe("ProfileFilter", () => {
  it("names the group with its visible label and disables a profile without a score", () => {
    const doc = parse(
      renderToStaticMarkup(
        <ProfileFilter
          id="p"
          label="Filter by profile"
          profiles={profileOptions}
          active="ai_search_visibility"
          onSelect={() => undefined}
        />,
      ),
    );
    expect(doc.querySelector('[role="group"]')?.getAttribute("aria-labelledby")).toBe("p-label");
    expect(doc.getElementById("p-label")?.textContent).toBe("Filter by profile");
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
          userAgent="*"
          agents="AI crawlers: GPTBot"
          directives={[{ directive: "disallow", path: "/checkout/" }]}
          truncated="More rules."
        />,
      ),
    );
    expect(doc.querySelector("h5")?.textContent).toBe("User-agent: *");
    expect(doc.querySelector("li")?.textContent).toBe("Disallow/checkout/");
    expect(doc.body.textContent).toContain("More rules.");
  });

  it("explains a group that does not exist instead of listing rules", () => {
    const doc = parse(
      renderToStaticMarkup(
        <RobotsGroupCard
          userAgent={null}
          agents="AI crawlers: X"
          directives={[]}
          noGroup="No group."
        />,
      ),
    );
    expect(doc.querySelector("h5")).toBeNull();
    expect(doc.querySelector("ul")).toBeNull();
    expect(doc.body.textContent).toContain("No group.");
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
