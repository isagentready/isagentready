/**
 * Every blocker and every remedy of a failed access gate is a message of the
 * `scanner` catalog with an English and a Dutch text. A new reason or remedy
 * without a message fails here.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import scannerCatalog from "../../i18n/catalog/scanner.json";
import {
  blockerMessages,
  pageFailureMessages as siteFailureMessages,
  remedyMessages,
} from "../src/access-gate.ts";
import {
  pageBlockerMessages,
  pageFailureMessages,
  pageRemedyMessages,
} from "../src/page/access-gate.ts";

const byId = new Map(Arr.map(scannerCatalog.messages, (message) => [message.id, message] as const));

const placeholders = (text: string): ReadonlyArray<string> =>
  Arr.sort(
    Arr.map([...Str.matchAll(/%\{(\w+)\}/gu)(text)], (match) => match[1] ?? ""),
    Order.String,
  );

const messages = [
  ...Arr.map(
    Rec.toEntries(blockerMessages),
    ([name, message]) => [`blocker ${name}`, message] as const,
  ),
  ...Arr.map(
    Rec.toEntries(remedyMessages),
    ([name, message]) => [`remedy ${name}`, message] as const,
  ),
  ...Arr.map(
    Rec.toEntries(pageBlockerMessages),
    ([name, message]) => [`page blocker ${name}`, message] as const,
  ),
  ...Arr.map(
    Rec.toEntries(pageRemedyMessages),
    ([name, message]) => [`page remedy ${name}`, message] as const,
  ),
  ...Arr.flatMap(
    Rec.toEntries(siteFailureMessages),
    ([name, { blocker, remedy }]) =>
      [
        [`site failure blocker ${name}`, blocker],
        [`site failure remedy ${name}`, remedy],
      ] as const,
  ),
  ...Arr.flatMap(
    [...pageFailureMessages],
    ([name, { blocker, remedy }]) =>
      [
        [`page failure blocker ${name}`, blocker],
        [`page failure remedy ${name}`, remedy],
      ] as const,
  ),
];

describe("the messages of the access gate", () => {
  it.each(messages)("%s has an English and a Dutch text", (_name, message) => {
    const entry = byId.get(message.id);
    expect(entry?.msgid).toBe(message.msgid);
    expect(entry?.context).toBeNull();
    // An empty English translation means the msgid itself, as in Gettext.
    expect(entry?.translations.en).toEqual([""]);
    const dutch = entry?.translations.nl[0] ?? "";
    expect(dutch).not.toBe("");
    expect(dutch).not.toBe(message.msgid);
    expect(placeholders(dutch)).toEqual(placeholders(message.msgid));
  });
});
