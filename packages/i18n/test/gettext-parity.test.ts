import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { translate, type Bindings } from "../src/dynamic.ts";
import { gettextDomains } from "../src/message-id.ts";
import { isLocale, locales } from "../src/paraglide/runtime.js";

/**
 * The fixture holds the output of Gettext in the Elixir application for each message.
 * `scripts/gettext-oracle.exs` writes it.
 */
type OracleCase = {
  readonly id: string;
  readonly locale: string;
  readonly bindings: Bindings;
  readonly output: string;
};

const fixtureDir = path.join(import.meta.dirname, "fixtures");
const catalogDir = path.join(import.meta.dirname, "../catalog");

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

const isBindings = (value: unknown): value is Bindings =>
  isRecord(value) &&
  Object.values(value).every(
    (binding) => typeof binding === "string" || typeof binding === "number",
  );

const isOracleCase = (value: unknown): value is OracleCase =>
  isRecord(value) &&
  typeof value["id"] === "string" &&
  typeof value["locale"] === "string" &&
  typeof value["output"] === "string" &&
  isBindings(value["bindings"]);

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

const oracleSource = readJson(path.join(fixtureDir, "gettext-oracle.json"));
const oracle = Array.isArray(oracleSource) ? oracleSource.filter(isOracleCase) : [];

const messagesOf = (file: string): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const catalog = existsSync(file) ? readJson(file) : null;
  const messages =
    isRecord(catalog) && Array.isArray(catalog["messages"]) ? catalog["messages"] : [];
  return messages.filter((message: unknown) => isRecord(message));
};

const idsOf = (messages: ReadonlyArray<Readonly<Record<string, unknown>>>): ReadonlyArray<string> =>
  messages.flatMap((message) => (typeof message["id"] === "string" ? [message["id"]] : []));

/**
 * The messages without a Gettext source (`catalog/additions`): the texts of
 * the TypeScript stack only, for example methodology 2027-01. Gettext has no
 * output for them, so the oracle does not cover them.
 */
const additions = gettextDomains.flatMap((domain) =>
  messagesOf(path.join(catalogDir, "additions", `${domain}.json`)),
);
const additionIds = new Set(idsOf(additions));

const catalogIds = gettextDomains.flatMap((domain) =>
  idsOf(messagesOf(path.join(catalogDir, `${domain}.json`))).filter((id) => !additionIds.has(id)),
);

describe("Gettext parity", () => {
  it("reads every case of the fixture", () => {
    expect(Array.isArray(oracleSource)).toBe(true);
    expect(oracle.length).toBe(Array.isArray(oracleSource) ? oracleSource.length : -1);
  });

  it("gives each message without a Gettext source a Dutch text", () => {
    const missing = additions.flatMap((message) => {
      const translations = message["translations"];
      const nl = isRecord(translations) ? translations["nl"] : undefined;
      return Array.isArray(nl) && typeof nl[0] === "string" && nl[0] !== ""
        ? []
        : [String(message["id"])];
    });
    expect(additions.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });

  it("covers each message of each catalog in each locale", () => {
    const covered = new Set(oracle.map((oracleCase) => `${oracleCase.id}|${oracleCase.locale}`));
    const missing = catalogIds.flatMap((id) =>
      locales
        .filter((locale) => !covered.has(`${id}|${locale}`))
        .map((locale) => `${id}|${locale}`),
    );
    expect(missing).toEqual([]);
  });

  it("gives the Gettext output for each message, locale and binding set", () => {
    const differences = oracle.flatMap((oracleCase) => {
      const locale = isLocale(oracleCase.locale) ? oracleCase.locale : undefined;
      const actual =
        locale === undefined ? null : translate(oracleCase.id, oracleCase.bindings, locale);
      return actual === oracleCase.output
        ? []
        : [
            {
              id: oracleCase.id,
              locale: oracleCase.locale,
              bindings: oracleCase.bindings,
              expected: oracleCase.output,
              actual,
            },
          ];
    });
    expect(differences).toEqual([]);
  });

  it("checks plural messages with the counts 0, 1, 2 and 5", () => {
    const counts = new Set(
      oracle.flatMap((oracleCase) =>
        typeof oracleCase.bindings["count"] === "number" ? [oracleCase.bindings["count"]] : [],
      ),
    );
    expect([...counts].toSorted((left, right) => left - right)).toEqual([0, 1, 2, 5]);
  });
});
