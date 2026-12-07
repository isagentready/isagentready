import { describe, expect, it } from "@effect/vitest";
import {
  MAX_SEARCH_LENGTH,
  normalizeSearch,
  parsePage,
  parseParams,
  queryString,
  rankingsPath,
  rawParam,
  visibleDomain,
  withFilter,
} from "../src/params.ts";

const choices = {
  categories: ["discovery", "protocols"],
  grades: ["high", "mid", "low"],
  defaultCategory: null,
};

describe("parsePage (parse_page/1)", () => {
  it("reads the leading digits above 0, as Integer.parse/1", () => {
    expect(parsePage(undefined)).toBe(1);
    expect(parsePage("3")).toBe(3);
    expect(parsePage("2abc")).toBe(2);
    expect(parsePage("+4")).toBe(4);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("-2")).toBe(1);
    expect(parsePage(" 3")).toBe(1);
    expect(parsePage("abc")).toBe(1);
    expect(parsePage("99999999999999999999")).toBe(999_999_999);
  });
});

describe("normalizeSearch", () => {
  it("removes control, format and bidirectional override characters", () => {
    expect(normalizeSearch("  Stripe.COM ")).toBe("stripe.com");
    expect(normalizeSearch("a\u0000b\u202Ec​d\u0007")).toBe("abcd");
    expect(normalizeSearch("\u202Emoc.elgoog")).toBe("moc.elgoog");
  });

  it("bounds the length in characters", () => {
    expect(Array.from(normalizeSearch("\u{1F600}".repeat(300)))).toHaveLength(MAX_SEARCH_LENGTH);
  });

  it("bounds a raw value before the API sees it", () => {
    expect(rawParam("x".repeat(5_000))).toHaveLength(400);
    expect(rawParam(["array"])).toBeUndefined();
  });
});

describe("visibleDomain", () => {
  it("replaces invisible and bidirectional characters", () => {
    expect(visibleDomain("evil\u202Emoc.example")).toBe("evil\uFFFDmoc.example");
    expect(visibleDomain("a\u200Bb\u0000.example")).toBe("a\uFFFDb\uFFFD.example");
    expect(visibleDomain("stripe.com")).toBe("stripe.com");
  });
});

describe("parseParams", () => {
  it("keeps known values and drops unknown ones", () => {
    expect(
      parseParams(
        { page: "2", sort: "newest", category: "protocols", grade: "mid", search: "<b>x</b>" },
        choices,
      ),
    ).toEqual({ page: 2, sort: "newest", category: "protocols", grade: "mid", search: "<b>x</b>" });
    expect(parseParams({ sort: "evil", category: "evil", grade: "evil" }, choices)).toEqual({
      page: 1,
      sort: "score_desc",
      category: null,
      grade: null,
      search: "",
    });
  });

  it("uses the default category until the visitor picks all", () => {
    const site = { ...choices, defaultCategory: "protocols" };
    expect(parseParams({}, site).category).toBe("protocols");
    expect(parseParams({ category: "all" }, site).category).toBeNull();
  });
});

describe("links", () => {
  const params = parseParams({}, choices);

  it("omits defaults and orders keys as URI.encode_query/1", () => {
    expect(queryString(params)).toBe("");
    expect(
      queryString({
        page: 3,
        sort: "domain",
        category: "protocols",
        grade: "low",
        search: "a b&c",
      }),
    ).toBe("category=protocols&grade=low&page=3&search=a+b%26c&sort=domain");
  });

  it("goes to page 1 when a filter changes", () => {
    expect(withFilter({ ...params, page: 5 }, { sort: "newest" })).toEqual({
      ...params,
      sort: "newest",
    });
  });

  it("builds the path of an industry and the all value of a site default", () => {
    expect(rankingsPath("finance", { ...params, page: 2 })).toBe("/rankings/finance?page=2");
    expect(rankingsPath(null, params, "protocols")).toBe("/rankings?category=all");
    expect(rankingsPath(null, { ...params, category: "protocols" }, "protocols")).toBe("/rankings");
  });
});
