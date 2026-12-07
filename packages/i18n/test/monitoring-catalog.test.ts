import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { parseCatalog } from "../scripts/catalog.ts";
import { messageId } from "../src/message-id.ts";
import { monitoringCopy } from "../src/monitoring-copy.ts";
import { monitoringText } from "../src/monitoring-text.ts";

/**
 * The `monitoring` domain is converted from the Elixir source of
 * `MonitoringCopy` (`scripts/monitoring-copy.exs`). These checks keep the
 * catalog and the key map equal to that source.
 */
const read = (file: string): unknown =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, "..", file), "utf8"));

const source = read("source/monitoring-copy.json");
const catalog = parseCatalog(read("catalog/monitoring.json"));

const pairs = (value: unknown): ReadonlyArray<{ readonly en: string; readonly nl: string }> =>
  typeof value === "object" && value !== null && Array.isArray(Reflect.get(value, "localized"))
    ? Reflect.get(value, "localized")
    : [];

const keys = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  typeof value === "object" && value !== null && Array.isArray(Reflect.get(value, "keys"))
    ? Reflect.get(value, "keys")
    : [];

/** The value when it is an object, else an empty object. */
const objectOr = (value: unknown): object =>
  typeof value === "object" && value !== null ? value : {};

/** A property of a value, or `undefined` when the value is not an object. */
const propertyOf = (value: unknown, key: string): unknown => Reflect.get(objectOr(value), key);

describe("the monitoring catalog", () => {
  it("holds each localized pair of the Elixir source with its identifier", () => {
    const messages = typeof catalog === "string" ? [] : catalog.messages;
    const byId = new Map(messages.map((message) => [message.id, message]));
    const skipped = pairs(source).filter((pair) => !byId.has(messageId("monitoring", pair.en)));
    // One pair names other bindings in each locale; its page builds the text.
    expect(skipped.map((pair) => pair.en)).toHaveLength(1);
    for (const pair of pairs(source)) {
      const message = byId.get(messageId("monitoring", pair.en));
      if (message !== undefined) {
        expect(message.translations["nl"]).toEqual([pair.nl]);
        expect(message.translations["en"]).toEqual([pair.en]);
      }
    }
  });

  it("maps each key of the Elixir source to a message that gives its text", () => {
    const text = (name: string, locale: "en" | "nl"): unknown => {
      const message: unknown = Reflect.get(monitoringText, name);
      return typeof message === "function"
        ? Reflect.apply(message, undefined, [{}, { locale }])
        : undefined;
    };
    const localizedKeys = new Set(
      keys(source).flatMap((key) => (key["source"] === "localized" ? [String(key["key"])] : [])),
    );
    for (const key of keys(source)) {
      const name = String(key["key"]);
      if (key["source"] === "localized") {
        expect(text(name, "nl")).toBe(key["nl"]);
        expect(text(name, "en")).toBe(key["en"]);
      }
      const msgid = String(key["msgid"]);
      if (
        key["source"] === "gettext" &&
        key["pattern"] === null &&
        !localizedKeys.has(name) &&
        !msgid.includes("%{")
      ) {
        expect(text(name, "en")).toBe(msgid);
      }
    }
  });

  it("gives each field of a copy function the text of the Elixir source", () => {
    const fields = Object.entries(objectOr(propertyOf(source, "functions"))).flatMap(
      ([name, sourceFields]) =>
        Object.entries(objectOr(sourceFields)).map(([field, value]) => ({
          message: propertyOf(Reflect.get(monitoringCopy, name), field),
          nl: propertyOf(value, "nl"),
        })),
    );
    let checked = 0;
    for (const { message, nl } of fields) {
      if (typeof message === "function" && typeof nl === "string" && !nl.includes("%{")) {
        expect(Reflect.apply(message, undefined, [{}, { locale: "nl" }])).toBe(nl);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});
