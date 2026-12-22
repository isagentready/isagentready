/** The compact page record of a report: which fields of a scan or a stored page it keeps. */
import { describe, expect, it } from "@effect/vitest";
import { categoryRecords, storedPageRecord } from "../src/PageRecord.ts";

const repair = {
  details: "Found %{count} characters",
  details_bindings: { count: 13 },
  recommendation: "Render %{tag}",
  recommendation_bindings: { tag: "main" },
  why: "Readable content",
  code_example: "<main>",
  references: [{ title: "Guide", url: "https://example.org/guide" }],
};

describe("categoryRecords", () => {
  it("keeps the repair fields of a failed or partial checkpoint and drops a checkpoint without id or status", () => {
    const [category] = categoryRecords([
      {
        score: 50,
        checkpoints: [
          { id: "3.1", name: "Content", status: "partial", score: 1, max_score: 2, ...repair },
          { name: "No id", status: "fail" },
          { id: "3.2", name: "No status" },
          { id: "3.3", status: "pass", score: 1, max_score: 1, ...repair },
        ],
      },
    ]);
    expect(category).toEqual({
      category: "",
      score: 50,
      checkpoints: [
        {
          id: "3.1",
          name: "Content",
          status: "partial",
          score: 1,
          max_score: 2,
          score_role: null,
          ...repair,
        },
        {
          id: "3.3",
          name: null,
          status: "pass",
          score: 1,
          max_score: 1,
          score_role: null,
          details: null,
          details_bindings: null,
          recommendation: null,
          recommendation_bindings: null,
          why: null,
          code_example: null,
          references: [],
        },
      ],
    });
  });

  it("keeps only finite numbers as scores and only scalar values as bindings", () => {
    const [category] = categoryRecords([
      {
        category: "semantics",
        score: Number.POSITIVE_INFINITY,
        checkpoints: [
          {
            id: "3.1",
            status: "fail",
            score: "1",
            max_score: Number.NaN,
            details_bindings: {
              text: "x",
              flag: false,
              empty: null,
              count: 3,
              infinite: Number.POSITIVE_INFINITY,
              list: [1],
            },
            recommendation_bindings: { nested: { a: 1 } },
            references: [{ title: "No URL" }, { url: "https://example.org/no-title" }, "text"],
          },
        ],
      },
    ]);
    expect(category?.score).toBeNull();
    const [checkpoint] = category?.checkpoints ?? [];
    expect([checkpoint?.score, checkpoint?.max_score]).toEqual([null, null]);
    expect(checkpoint?.details_bindings).toEqual({ text: "x", flag: false, empty: null, count: 3 });
    expect(checkpoint?.recommendation_bindings).toBeNull();
    expect(checkpoint?.references).toEqual([]);
  });
});

describe("storedPageRecord", () => {
  it("keeps the status of a blocked or failed page and gives a missing URL as empty text", () => {
    expect(storedPageRecord({ status: "failed", error: "timeout" })).toEqual({
      url: "",
      status: "failed",
      overall_score: null,
      letter_grade: null,
      surfaces: [],
      categories: [],
      error: "timeout",
    });
    expect(storedPageRecord({ url: "https://example.com/", status: "blocked" }).status).toBe(
      "blocked",
    );
    expect(storedPageRecord({ url: "https://example.com/", status: "other" }).status).toBe(
      "failed",
    );
  });

  it("keeps only the text surfaces of a completed page, and the website surface when none is text", () => {
    const page = (surfaces: unknown) =>
      storedPageRecord({
        url: "https://example.com/",
        status: "completed",
        surface_classification: { surfaces },
      }).surfaces;
    expect(page(["website", 5, "api"])).toEqual(["website", "api"]);
    expect(page([5])).toEqual(["website"]);
  });
});
