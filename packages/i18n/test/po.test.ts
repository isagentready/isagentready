import { describe, expect, it } from "vite-plus/test";
import { buildCatalog, convertPo } from "../scripts/catalog.ts";
import { parsePo } from "../scripts/po.ts";

const source = String.raw`
msgid ""
msgstr ""
"Language: nl\n"
"Plural-Forms: nplurals=2; plural=(n != 1);\n"

#: lib/example.ex
#, elixir-autogen, elixir-format
msgid "Hello %{name}"
msgstr "Hallo %{name}"

msgid ""
"A long "
"message with \"quotes\" and a \\ backslash\n"
msgstr ""

msgctxt "button"
msgid "Open"
msgstr "Openen"

msgid "%{count} file"
msgid_plural "%{count} files"
msgstr[0] "%{count} bestand"
msgstr[1] "%{count} bestanden"
`;

describe("parsePo", () => {
  it("reads singular, multi-line, context and plural entries and skips the header", () => {
    expect(parsePo(source)).toEqual({
      ok: true,
      entries: [
        { context: null, msgid: "Hello %{name}", plural: null, forms: ["Hallo %{name}"] },
        {
          context: null,
          msgid: 'A long message with "quotes" and a \\ backslash\n',
          plural: null,
          forms: [""],
        },
        { context: "button", msgid: "Open", plural: null, forms: ["Openen"] },
        {
          context: null,
          msgid: "%{count} file",
          plural: "%{count} files",
          forms: ["%{count} bestand", "%{count} bestanden"],
        },
      ],
    });
  });

  it("reports an unknown escape with its line", () => {
    expect(parsePo('msgid "a\\q"\nmsgstr ""\n')).toEqual({
      ok: false,
      error: "Unknown escape on line 1",
    });
  });

  it("reports content that is not PO syntax", () => {
    expect(parsePo('msgid "a"\nmsgstr "b"\nnot po\n')).toEqual({
      ok: false,
      error: "Unexpected content: not po on line 3",
    });
  });
});

describe("buildCatalog", () => {
  it("merges the locales and keeps an entry that only one locale has", () => {
    const result = buildCatalog("default", {
      en: [{ context: null, msgid: "Save", plural: null, forms: [""] }],
      nl: [
        { context: null, msgid: "Save", plural: null, forms: ["Opslaan"] },
        { context: null, msgid: "Only Dutch", plural: null, forms: ["Alleen Nederlands"] },
      ],
    });
    expect(result).toEqual({
      ok: true,
      catalog: {
        domain: "default",
        messages: [
          {
            id: "default_only_dutch_25bf4523",
            context: null,
            msgid: "Only Dutch",
            plural: null,
            translations: { nl: ["Alleen Nederlands"] },
          },
          {
            id: "default_save_d5b2588e",
            context: null,
            msgid: "Save",
            plural: null,
            translations: { en: [""], nl: ["Opslaan"] },
          },
        ],
      },
    });
  });

  it("rejects a msgid with a different plural form per locale", () => {
    const result = buildCatalog("default", {
      en: [{ context: null, msgid: "file", plural: "files", forms: ["", ""] }],
      nl: [{ context: null, msgid: "file", plural: null, forms: ["bestand"] }],
    });
    expect(result.ok).toBe(false);
  });
});

describe("convertPo", () => {
  it("parses each locale and merges the entries", () => {
    const catalog = convertPo("errors", { en: source, nl: source });
    expect(typeof catalog === "string" ? catalog : catalog.messages.length).toBe(4);
  });

  it("names the locale of a parse error", () => {
    expect(convertPo("errors", { en: source, nl: "not po" })).toBe(
      "errors: nl Unexpected content: not po on line 1",
    );
  });
});
