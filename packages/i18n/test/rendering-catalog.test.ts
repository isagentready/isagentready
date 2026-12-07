import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { messageId } from "../src/message-id.ts";
import { translate } from "../src/dynamic.ts";

/**
 * The `rendering` domain has no Gettext catalog, so the parity test does not
 * cover it. These checks keep its source file complete.
 */
const catalog: unknown = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "../catalog/rendering.json"), "utf8"),
);

interface Entry {
  readonly id: string;
  readonly msgid: string;
  readonly translations: { readonly en: ReadonlyArray<string>; readonly nl: ReadonlyArray<string> };
}

const isEntry = (value: unknown): value is Entry =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "id") === "string" &&
  typeof Reflect.get(value, "msgid") === "string";

const entries: ReadonlyArray<Entry> =
  typeof catalog === "object" && catalog !== null && Array.isArray(Reflect.get(catalog, "messages"))
    ? Reflect.get(catalog, "messages").filter(isEntry)
    : [];

const placeholders = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(/%\{(\w+)\}/g)].map((match) => match[1] ?? "").sort();

describe("rendering catalog", () => {
  it("has messages", () => {
    expect(entries.length).toBeGreaterThan(40);
  });

  it.each(entries.map((entry) => [entry.msgid, entry] as const))(
    "%s has a stable id, both locales and the same placeholders",
    (_msgid, entry) => {
      expect(entry.id).toBe(messageId("rendering", entry.msgid));
      expect(entry.translations.en).toEqual([entry.msgid]);
      expect(entry.translations.nl).toHaveLength(1);
      expect(entry.translations.nl[0]).not.toBe("");
      expect(placeholders(entry.translations.nl[0] ?? "")).toEqual(placeholders(entry.msgid));
    },
  );

  it("compiles to message functions in both locales", () => {
    expect(translate("rendering_methodology_version_cb8cac3d", { version: "X" }, "nl")).toBe(
      "Methodologie X",
    );
    expect(translate("rendering_methodology_version_cb8cac3d", { version: "X" }, "en")).toBe(
      "Methodology X",
    );
  });
});
