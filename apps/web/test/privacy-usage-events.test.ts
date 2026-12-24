/**
 * The privacy statement names each kind of PostHog event, in both languages. The copy and tab
 * events send a fixed name, never the copied text.
 */
import { describe, expect, it } from "vite-plus/test";
import { privacyCopy, privacyLastUpdated } from "../src/pages/page-copy.ts";

const analyticsBody = (locale: "en" | "nl"): string =>
  privacyCopy(locale).sections.find((section) => section.body.includes("PostHog"))?.body ?? "";

describe("the privacy statement", () => {
  it("names the copy clicks and the install card choices in English and Dutch", () => {
    expect(analyticsBody("en")).toContain("clicks on copy buttons");
    expect(analyticsBody("en")).toContain("tool choices in the install card");
    expect(analyticsBody("en")).toContain("The copied text is never sent.");
    expect(analyticsBody("en")).toContain("Fallow Cloud");
    expect(analyticsBody("nl")).toContain("klikken op kopieerknoppen");
    expect(analyticsBody("nl")).toContain("de keuze van een tool in de installatiekaart");
    expect(analyticsBody("nl")).toContain("De gekopieerde tekst wordt nooit verstuurd.");
    expect(analyticsBody("nl")).toContain("Fallow Cloud");
    expect(privacyLastUpdated).toBe("2026-12-24");
  });
});
