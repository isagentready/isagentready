import { describe, expect, it } from "vite-plus/test";
import { toBundle, toPattern } from "../scripts/bundles.ts";
import { parseCatalog } from "../scripts/catalog.ts";

describe("toPattern", () => {
  it("splits text and placeholders", () => {
    expect(toPattern("Hello %{name}, you have %{count} files")).toEqual([
      { type: "text", value: "Hello " },
      { type: "expression", arg: { type: "variable-reference", name: "name" } },
      { type: "text", value: ", you have " },
      { type: "expression", arg: { type: "variable-reference", name: "count" } },
      { type: "text", value: " files" },
    ]);
  });

  it("keeps an empty text as one text part", () => {
    expect(toPattern("")).toEqual([{ type: "text", value: "" }]);
  });
});

describe("toBundle", () => {
  it("falls back to the msgid and the msgid_plural for empty forms", () => {
    const bundle = toBundle({
      id: "default_file",
      context: null,
      msgid: "%{count} file",
      plural: "%{count} files",
      translations: { en: ["", ""], nl: ["%{count} bestand", ""] },
    });
    expect(bundle.declarations).toEqual([{ type: "input-variable", name: "count" }]);
    const dutch = bundle.messages.find((message) => message.locale === "nl");
    expect(dutch?.variants.map((variant) => variant.pattern)).toEqual([
      toPattern("%{count} bestand"),
      toPattern("%{count} files"),
    ]);
    expect(dutch?.variants.map((variant) => variant.matches)).toEqual([
      [{ type: "literal-match", key: "count", value: "1" }],
      [{ type: "catchall-match", key: "count" }],
    ]);
  });

  it("declares the placeholders of every locale", () => {
    const bundle = toBundle({
      id: "default_hello",
      context: null,
      msgid: "Hello",
      plural: null,
      translations: { nl: ["Hallo %{name}"] },
    });
    expect(bundle.declarations).toEqual([{ type: "input-variable", name: "name" }]);
    expect(bundle.messages.map((message) => message.variants[0]?.pattern)).toEqual([
      toPattern("Hello"),
      toPattern("Hallo %{name}"),
    ]);
  });
});

describe("parseCatalog", () => {
  it("reads a valid catalog", () => {
    const message = {
      id: "x",
      context: null,
      msgid: "X",
      plural: null,
      translations: { nl: ["Y"] },
    };
    expect(parseCatalog({ domain: "errors", messages: [message] })).toEqual({
      domain: "errors",
      messages: [message],
    });
  });

  it("reports an unknown domain and an invalid message", () => {
    expect(parseCatalog({ domain: "other", messages: [] })).toBe('Invalid catalog domain: "other"');
    expect(parseCatalog({ domain: "errors", messages: [{ id: 1 }] })).toBe(
      'Invalid catalog message: {"id":1}',
    );
  });
});
