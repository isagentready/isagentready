import { describe, expect, it } from "@effect/vitest";
import { renderTexts } from "../src/rendering/texts.ts";

describe("renderTexts", () => {
  it("reads both locales of the rendering catalog and fills the placeholders", () => {
    const nl = renderTexts("nl");
    const en = renderTexts("en");
    expect(nl.reportTitle).toBe("Rapport AI-agentgereedheid");
    expect(en.reportTitle).toBe("AI Agent Readiness Report");
    expect(nl.coreScore(12, 30)).toBe("Kernscore 12/30");
    expect(en.weight(30)).toBe("30% weight");
    expect(nl.summaryScore(61, "C")).toBe(
      "De gemeten stabiele kerndekking is 61/100, met methodologiecijfer C.",
    );
    expect(en.status.skip).toBe("Skipped");
    expect(en.v4.whatToFixFirst).toBe("What to fix first");
    expect(nl.v4.whatToFixFirst).toBe("Wat eerst te verbeteren");
    expect(en.v4.howToFix).toBe("How to fix");
    expect(nl.v4.howToFix).toBe("Zo los je het op");
    expect(nl.v4.pageWord).toBe("Pagina");
    expect(nl.v4.ofWord).toBe("van");
    expect(nl.v4.weightsRescaleNote(85)).toBe("Gescoorde gewichten (85%) schalen naar 100 ptn.");
    expect(nl.v4.checkpointPoints(10)).toBe("+10 controlepunt-ptn");
  });

  it("keeps a placeholder value as text, also when it looks like a placeholder", () => {
    expect(renderTexts("en").documentTitle("%{domain}")).toBe(
      "AI Agent Readiness Report: %{domain}",
    );
  });
});
