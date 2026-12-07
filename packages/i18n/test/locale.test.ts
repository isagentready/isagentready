import { describe, expect, it } from "vite-plus/test";
import { localeFromPath, preferredLocale } from "../src/locale.ts";
import { m } from "../src/paraglide/messages.js";
import { paraglideMiddleware } from "../src/server.ts";

describe("localeFromPath", () => {
  it("reads the first path segment", () => {
    expect(localeFromPath("/nl/rankings")).toBe("nl");
    expect(localeFromPath("/en")).toBe("en");
  });

  it("gives undefined for a path without a supported locale", () => {
    expect(localeFromPath("/")).toBeUndefined();
    expect(localeFromPath("/de/about")).toBeUndefined();
    expect(localeFromPath("/rankings/en")).toBeUndefined();
  });
});

describe("preferredLocale", () => {
  // The same cases as LocaleRedirectController.detect_locale/1 in the Elixir application.
  it.each([
    [null, "en"],
    ["nl-NL,nl;q=0.9,en;q=0.8", "nl"],
    ["en-US,en;q=0.9", "en"],
    ["de-DE,de;q=0.9,nl;q=0.8,en;q=0.7", "nl"],
    ["en;q=0.5,nl;q=0.9", "nl"],
    ["NL", "nl"],
    ["fr,de", "en"],
    ["*", "en"],
  ])("selects the locale for %s", (header, expected) => {
    expect(preferredLocale(header)).toBe(expected);
  });
});

describe("paraglideMiddleware", () => {
  it("renders messages in the locale of the request path", async () => {
    const render = async (url: string): Promise<string> => {
      const response = await paraglideMiddleware(
        new Request(url),
        () => new Response(m.default_1_selected_check_3644f003({ count: 2 })),
      );
      return response.text();
    };
    const [dutch, english] = await Promise.all([
      render("https://isagentready.com/nl/monitoring"),
      render("https://isagentready.com/en/monitoring"),
    ]);
    expect(dutch).toBe("2 gekozen controles");
    expect(english).toBe("2 selected checks");
  });
});
