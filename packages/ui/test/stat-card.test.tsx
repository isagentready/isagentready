// @vitest-environment happy-dom
/**
 * The server text and mount behavior of an animated stat card.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { StatCard } from "../src/cards/stat-card.tsx";
import { CommandBlock } from "../src/features/command-block.tsx";
import { countStart, countUp } from "../src/hooks/count-up.ts";

describe("an animated stat card", () => {
  it("renders the final value in the server HTML", () => {
    const html = renderToStaticMarkup(
      <StatCard label="AVG SCORE" value="58" animateTo={58} animateSuffix="/100" />,
    );
    expect(html).toContain('<span data-count-value="">58/100</span>');
    expect(html).toContain('data-from="0"');
    const total = renderToStaticMarkup(
      <StatCard label="WEBSITES SCANNED" value="5,336" animateTo={5336} />,
    );
    expect(total).toContain('<span data-count-value="">5,336</span>');
  });
});

describe("the start of a count-up", () => {
  it("keeps the server value of a count in view, so the number does not jump down", () => {
    expect(countStart({ visibleAtMount: true, reducedMotion: false })).toBe("keep");
    expect(countStart({ visibleAtMount: false, reducedMotion: true })).toBe("keep");
  });

  it("animates a count below the fold when it scrolls into view", () => {
    expect(countStart({ visibleAtMount: false, reducedMotion: false })).toBe("animate");
  });

  it("keeps the real value below the fold until intersection instead of flashing zero", () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = observe;
        unobserve = vi.fn();
        disconnect = disconnect;
      },
    );
    const el = document.createElement("div");
    el.dataset["from"] = "0";
    el.dataset["to"] = "58";
    el.dataset["suffix"] = "/100";
    const span = document.createElement("span");
    span.setAttribute("data-count-value", "");
    span.textContent = "58/100";
    el.appendChild(span);
    el.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 1200, width: 100, height: 100 });

    const cleanup = countUp(el);
    expect(span.textContent).toBe("58/100");
    expect(observe).toHaveBeenCalledWith(el);
    cleanup();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("CommandBlock wrapping", () => {
  it("scrolls single-line commands horizontally without breaking flags mid-word", () => {
    const html = renderToStaticMarkup(
      <CommandBlock command="claude mcp add isagentready-mcp -- npx -y isagentready-mcp" />,
    );
    expect(html).toContain("whitespace-nowrap");
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain('tabindex="0"');
    expect(html).not.toContain("wrap-break-word");
  });
});
