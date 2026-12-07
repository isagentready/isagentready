/**
 * Port of the mechanism tests of `test/isagentready_web/scan_translations_test.exs`.
 * The catalog is a small fixture; the real catalogs come from the `.po`
 * conversion unit.
 */
import { describe, expect, it } from "@effect/vitest";
import type { Checkpoint } from "../src/checkpoint.ts";
import {
  detailsOf,
  interpolateCheckpoint,
  type MessageCatalog,
  message,
  recommendationOf,
  translateCheckpoint,
  translateTrainingCheck,
} from "../src/messages.ts";

const nl: Readonly<Record<string, string>> = {
  "Skipped: %{reason}.": "Overgeslagen: %{reason}.",
  "Found %{count} issues on %{domain}": "%{count} problemen gevonden op %{domain}",
  "Common Crawl presence was not checked during this scan.":
    "Aanwezigheid in Common Crawl is tijdens deze scan niet gecontroleerd.",
  "HTTPS enabled": "HTTPS ingeschakeld",
  "Empty translation": "",
  "ai.txt found with %{line_count} %{line_word} of AI usage policy.":
    "ai.txt gevonden met %{line_count} %{line_word} beleid.",
};

const catalog: MessageCatalog = {
  lookup: (domain, locale, msgid) =>
    domain === "scanner" && locale === "nl" ? nl[msgid] : undefined,
};

const checkpoint = (fields: Partial<Checkpoint>): Checkpoint => ({
  id: "1.1",
  name: "Check",
  status: "pass",
  score: 0,
  max_score: 0,
  details: "",
  ...fields,
});

describe("message keys", () => {
  it("leaves out the bindings key when a message has no bindings", () => {
    expect(detailsOf(message("Valid robots.txt found."))).toEqual({
      details: "Valid robots.txt found.",
    });
    expect(
      detailsOf(
        message("Valid robots.txt found at %{url}.", { url: "https://example.com/robots.txt" }),
      ),
    ).toEqual({
      details: "Valid robots.txt found at %{url}.",
      details_bindings: { url: "https://example.com/robots.txt" },
    });
    expect(recommendationOf(message("Add %{url}.", { url: "x" }))).toEqual({
      recommendation: "Add %{url}.",
      recommendation_bindings: { url: "x" },
    });
  });
});

describe("translate_checkpoint/1", () => {
  it("passes through text without a translation", () => {
    const result = translateCheckpoint(
      catalog,
      "en",
      checkpoint({
        name: "HTTPS enabled",
        details: "The site uses HTTPS.",
        recommendation: "Enable HTTPS.",
        why: "HTTPS encrypts traffic.",
      }),
    );
    expect(result.name).toBe("HTTPS enabled");
    expect(result.details).toBe("The site uses HTTPS.");
    expect(result.recommendation).toBe("Enable HTTPS.");
    expect(result.why).toBe("HTTPS encrypts traffic.");
  });

  it("translates and interpolates the bindings", () => {
    const result = translateCheckpoint(
      catalog,
      "nl",
      checkpoint({
        name: "HTTPS enabled",
        details: "Found %{count} issues on %{domain}",
        details_bindings: { count: "3", domain: "example.com" },
      }),
    );
    expect(result.name).toBe("HTTPS ingeschakeld");
    expect(result.details).toBe("3 problemen gevonden op example.com");
  });

  it("keeps fields that are not translated", () => {
    const result = translateCheckpoint(
      catalog,
      "nl",
      checkpoint({
        code_example: `<meta name="robots" content="index">`,
        references: [{ title: "x", url: "https://example.com" }],
        score: 10,
      }),
    );
    expect(result.code_example).toBe(`<meta name="robots" content="index">`);
    expect(result.references).toEqual([{ title: "x", url: "https://example.com" }]);
    expect(result.score).toBe(10);
  });

  it("keeps null and empty fields", () => {
    const result = translateCheckpoint(
      catalog,
      "nl",
      checkpoint({ name: "", details: "", recommendation: null, why: null }),
    );
    expect(result.name).toBe("");
    expect(result.details).toBe("");
    expect(result.recommendation).toBeNull();
    expect(result.why).toBeNull();
  });

  it("does not add a missing field", () => {
    expect(
      "recommendation" in translateCheckpoint(catalog, "nl", checkpoint({ name: "Only name" })),
    ).toBe(false);
  });

  it("interpolates bindings into the recommendation", () => {
    const result = translateCheckpoint(
      catalog,
      "en",
      checkpoint({
        recommendation: "Add %{url} to robots.txt",
        recommendation_bindings: { url: "Allow: /" },
      }),
    );
    expect(result.recommendation).toBe("Add Allow: / to robots.txt");
  });

  it("skips translation when a placeholder has no binding", () => {
    const result = translateCheckpoint(
      catalog,
      "nl",
      checkpoint({ details: "Found %{count} issues", details_bindings: {} }),
    );
    expect(result.details).toBe("Found %{count} issues");
  });

  it("translates text when a stored binding is not used by the text", () => {
    const result = translateCheckpoint(
      catalog,
      "nl",
      checkpoint({
        details: "Skipped: %{reason}.",
        details_bindings: { reason: "niet aan de vereiste controle voldaan", other: "x" },
      }),
    );
    expect(result.details).toBe("Overgeslagen: niet aan de vereiste controle voldaan.");
  });

  it("fills all placeholders in one pass, as Gettext does", () => {
    // A binding value can come from a scanned page. It must not expand another binding.
    for (const bindings of [
      { a: "%{b}", b: "B" },
      { b: "B", a: "%{b}" },
    ]) {
      expect(
        translateCheckpoint(
          catalog,
          "en",
          checkpoint({ details: "Found %{a} and %{b}", details_bindings: bindings }),
        ).details,
      ).toBe("Found %{b} and B");
    }
  });

  it("falls back to the msgid for an empty msgstr, as Gettext does", () => {
    expect(
      translateCheckpoint(catalog, "nl", checkpoint({ details: "Empty translation" })).details,
    ).toBe("Empty translation");
  });
});

describe("translate_training_check/1", () => {
  it("translates name and details only", () => {
    const result = translateTrainingCheck(catalog, "nl", {
      id: "te.1",
      name: "Common Crawl presence",
      status: "unknown",
      details: "Common Crawl presence was not checked during this scan.",
      extra: null,
    });
    expect(result.details).toBe(
      "Aanwezigheid in Common Crawl is tijdens deze scan niet gecontroleerd.",
    );
    expect(result.status).toBe("unknown");
  });

  it("translates a training exposure check with its details bindings", () => {
    const result = translateTrainingCheck(catalog, "nl", {
      id: "te.4",
      name: "ai.txt policy",
      status: "found",
      details: "ai.txt found with %{line_count} %{line_word} of AI usage policy.",
      details_bindings: { line_count: "3", line_word: "lines" },
      extra: { line_count: 3 },
    });
    expect(result.details).toBe("ai.txt gevonden met 3 lines beleid.");
  });
});

describe("interpolate_checkpoint/1", () => {
  it("interpolates details and recommendation bindings without translation", () => {
    const result = interpolateCheckpoint(
      checkpoint({
        details: "Found %{count} items on %{domain}",
        details_bindings: { count: 5, domain: "test.com" },
        recommendation: "Add X-Frame-Options header with value %{value}",
        recommendation_bindings: { value: "DENY" },
      }),
    );
    expect(result.details).toBe("Found 5 items on test.com");
    expect(result.recommendation).toBe("Add X-Frame-Options header with value DENY");
  });

  it("leaves the template unchanged when bindings are empty or null", () => {
    expect(
      interpolateCheckpoint(
        checkpoint({ details: "Template with %{placeholder}", details_bindings: {} }),
      ).details,
    ).toBe("Template with %{placeholder}");
    expect(
      interpolateCheckpoint(
        checkpoint({ details: "Template with %{placeholder}", details_bindings: null }),
      ).details,
    ).toBe("Template with %{placeholder}");
  });

  it("does not touch name or why", () => {
    const result = interpolateCheckpoint(
      checkpoint({
        name: "Original %{name}",
        why: "Because %{reason}",
        details: "x",
        details_bindings: { name: "n", reason: "r" },
      }),
    );
    expect(result.name).toBe("Original %{name}");
    expect(result.why).toBe("Because %{reason}");
  });

  it("fills all placeholders in one pass, unlike Elixir", () => {
    // `ScanTranslations.interpolate/2` replaces binding after binding in key order and
    // gives "Found B and B". A value from a scanned page must not expand another binding.
    for (const bindings of [
      { a: "%{b}", b: "B" },
      { b: "B", a: "%{b}" },
    ]) {
      expect(
        interpolateCheckpoint(
          checkpoint({ details: "Found %{a} and %{b}", details_bindings: bindings }),
        ).details,
      ).toBe("Found %{b} and B");
    }
  });

  it("keeps a placeholder that has no binding", () => {
    expect(
      interpolateCheckpoint(
        checkpoint({ details: "%{a} and %{missing}", details_bindings: { a: "A" } }),
      ).details,
    ).toBe("A and %{missing}");
  });

  it("joins a list binding as iodata", () => {
    expect(
      interpolateCheckpoint(
        checkpoint({ details: "Evidence: %{e}", details_bindings: { e: ["a", "uth"] } }),
      ).details,
    ).toBe("Evidence: auth");
  });
});
