/** Port of `test/isagentready/scanning/checkers/html_analyzer_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import {
  detectActionButtons,
  detectFilterControls,
  detectSearchInputs,
  extractForms,
  type HtmlDocument,
  isRiskyForm,
  isValidToolName,
  parseHtml,
  scanSensitiveData,
} from "../src/html-analyzer.ts";
import { repeat } from "./support/text.ts";

const doc = (html: string): HtmlDocument => parseHtml(html) ?? [];

describe("parse/1", () => {
  it("parses valid HTML and rejects a non-string value", () => {
    expect(parseHtml("<html><body><p>Hello</p></body></html>")).toHaveLength(1);
    expect(parseHtml(null)).toBeUndefined();
    expect(parseHtml(42)).toBeUndefined();
  });
});

describe("extract_forms/1", () => {
  it("extracts forms with tool annotations", () => {
    const [form] = extractForms(
      doc(
        `<html><body><form tool-name="search" tool-description="Search products"><input type="text" name="q"></form></body></html>`,
      ),
    );
    expect(form?.tool_name).toBe("search");
    expect(form?.tool_description).toBe("Search products");
    expect(form?.tool_auto_submit).toBe(false);
  });

  it("extracts forms with non-hyphenated attributes", () => {
    const [form] = extractForms(
      doc(
        `<form toolname="search" tooldescription="Search products"><input type="text" name="q"></form>`,
      ),
    );
    expect(form?.tool_name).toBe("search");
    expect(form?.tool_description).toBe("Search products");
  });

  it("detects tool-auto-submit and toolautosubmit", () => {
    expect(
      extractForms(
        doc(
          `<form tool-name="search" tool-description="Search" tool-auto-submit><input name="q"></form>`,
        ),
      )[0]?.tool_auto_submit,
    ).toBe(true);
    expect(
      extractForms(
        doc(
          `<form toolname="search" tooldescription="Search" toolautosubmit><input name="q"></form>`,
        ),
      )[0]?.tool_auto_submit,
    ).toBe(true);
  });

  it("returns an empty list without forms and keeps forms without annotations", () => {
    expect(extractForms(doc("<html><body><p>No forms</p></body></html>"))).toEqual([]);
    const forms = extractForms(doc(`<form action="/search"><input type="text" name="q"></form>`));
    expect(forms).toHaveLength(1);
    expect(forms[0]?.tool_name).toBeUndefined();
  });
});

describe("extract_form_fields/2", () => {
  it("extracts fields with name and type", () => {
    const fields =
      extractForms(
        doc(
          `<form><input type="text" name="query"><input type="email" name="email"><select name="category"><option>A</option></select><textarea name="comments"></textarea></form>`,
        ),
      )[0]?.fields ?? [];
    expect(fields).toHaveLength(4);
    expect(Arr.some(fields, (field) => field.name === "query" && field.type === "text")).toBe(true);
    expect(Arr.some(fields, (field) => field.name === "email" && field.type === "email")).toBe(
      true,
    );
    expect(Arr.some(fields, (field) => field.name === "category")).toBe(true);
    expect(Arr.some(fields, (field) => field.name === "comments")).toBe(true);
  });

  it("skips hidden, submit, button and reset inputs", () => {
    const fields =
      extractForms(
        doc(
          `<form><input type="hidden" name="csrf"><input type="text" name="query"><input type="submit" value="Go"><input type="button" value="Cancel"><input type="reset" value="Clear"></form>`,
        ),
      )[0]?.fields ?? [];
    expect(Arr.map(fields, (field) => field.name)).toEqual(["query"]);
  });

  it("detects tool-param-description", () => {
    const field = extractForms(
      doc(
        `<form tool-name="search" tool-description="Search products"><input type="text" name="q" tool-param-description="Search keywords"></form>`,
      ),
    )[0]?.fields[0];
    expect(field?.tool_param_description).toBe("Search keywords");
  });

  it("detects an associated label by the for attribute", () => {
    expect(
      extractForms(
        doc(`<form><label for="q">Query</label><input id="q" type="text" name="q"></form>`),
      )[0]?.fields[0]?.has_label,
    ).toBe(true);
    expect(
      extractForms(doc(`<form><input type="text" name="q"></form>`))[0]?.fields[0]?.has_label,
    ).toBe(false);
  });
});

describe("detect_search_inputs/1", () => {
  it("detects type=search, name=q and inputs inside role=search", () => {
    expect(detectSearchInputs(doc(`<form><input type="search" name="s"></form>`))).not.toEqual([]);
    expect(detectSearchInputs(doc(`<form><input type="text" name="q"></form>`))).not.toEqual([]);
    expect(
      detectSearchInputs(doc(`<div role="search"><input type="text" name="term"></div>`)),
    ).not.toEqual([]);
    expect(detectSearchInputs(doc(`<form><input type="text" name="email"></form>`))).toEqual([]);
  });
});

describe("detect_action_buttons/1", () => {
  it("detects create, delete and commerce buttons and ignores other buttons", () => {
    expect(detectActionButtons(doc("<button>Create new item</button>"))[0]?.category).toBe(
      "create",
    );
    expect(detectActionButtons(doc("<button>Delete account</button>"))[0]?.category).toBe("delete");
    expect(detectActionButtons(doc("<button>Buy now</button>"))[0]?.category).toBe("commerce");
    expect(detectActionButtons(doc("<button>Learn more</button>"))).toEqual([]);
  });

  it("finds the parent form by value, as Elixir compares tuples", () => {
    // The two buttons are equal, so Elixir finds the first form for both.
    const buttons = detectActionButtons(
      doc(
        `<form toolname="x" tooldescription="y"><button>Buy</button></form><form><button>Buy</button></form>`,
      ),
    );
    expect(Arr.map(buttons, (button) => button.has_tool_name)).toEqual([true, true]);
  });

  it("checks the categories in the atom index order of OTP 28", () => {
    const categories = Arr.map(
      detectActionButtons(
        doc("<button>delete order</button><button>create update</button><button>buy new</button>"),
      ),
      (button) => button.category,
    );
    expect(categories).toEqual(["delete", "update", "create"]);
  });
});

describe("detect_filter_controls/1", () => {
  it("detects filter and sort selects and ignores other selects", () => {
    expect(
      detectFilterControls(doc(`<select name="category"><option>All</option></select>`)),
    ).not.toEqual([]);
    expect(
      detectFilterControls(doc(`<select name="sort"><option>Price</option></select>`)),
    ).not.toEqual([]);
    expect(
      detectFilterControls(doc(`<select name="country"><option>NL</option></select>`)),
    ).toEqual([]);
  });
});

describe("valid_tool_name?/1", () => {
  it("accepts the WebMCP name grammar", () => {
    for (const name of [
      "search",
      "search_products",
      "Search-Products.v2",
      "a",
      "search2",
      repeat("a", 128),
    ]) {
      expect(isValidToolName(name)).toBe(true);
    }
  });

  it("rejects names outside the WebMCP grammar", () => {
    for (const name of ["search products", "search/products", repeat("a", 129), "", null]) {
      expect(isValidToolName(name)).toBe(false);
    }
  });

  it("accepts one final newline, as PCRE `$` does", () => {
    expect(isValidToolName("search\n")).toBe(true);
    expect(isValidToolName("search\n\n")).toBe(false);
  });
});

describe("scan_sensitive_data/1", () => {
  const patterns = (text: unknown): ReadonlyArray<string> =>
    Arr.map(scanSensitiveData(text), (match) => match.pattern);

  it("detects tokens, keys, card numbers and passwords", () => {
    expect(patterns("Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9")).toContain("JWT token");
    expect(patterns("key: sk_live_abcdefghijklmnopqrstuvwxyz")).toContain("Stripe secret key");
    expect(patterns("token: ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toContain("GitHub PAT");
    expect(patterns("card: 4111 1111 1111 1111")).toContain("Credit card number");
    expect(patterns("password: mysecret123")).toContain("Plaintext password");
  });

  it("returns nothing for clean text or a non-string value", () => {
    expect(scanSensitiveData("Search for products by keyword")).toEqual([]);
    expect(scanSensitiveData(null)).toEqual([]);
  });

  it("truncates the match to 20 graphemes", () => {
    expect(scanSensitiveData("password=👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽")[0]?.match).toBe(
      "password=👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽...",
    );
  });
});

describe("risky_form?/1", () => {
  it("is risky with a password or card field", () => {
    expect(isRiskyForm({ fields: [{ type: "password", name: "password" }], node: undefined })).toBe(
      true,
    );
    expect(isRiskyForm({ fields: [{ type: "text", name: "card_number" }], node: undefined })).toBe(
      true,
    );
  });

  it("is safe for a search form", () => {
    const [form] = extractForms(doc(`<form><input type="text" name="query"></form>`));
    expect(form === undefined ? true : isRiskyForm(form)).toBe(false);
  });
});
