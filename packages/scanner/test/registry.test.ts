/**
 * Rules that every checker of the registry meets, tested over the whole
 * registry on hostile sites:
 *
 * - each `reason_code` is in the closed list of `reason-codes.ts`;
 * - each message identifier (`name`, `details`, `recommendation`, `why`) is
 *   a msgid of the scanner catalog in `packages/i18n`;
 * - a binding that holds site text renders as text: `%{name}` in a value
 *   stays literal;
 * - each checkpoint and each training exposure check stays under
 *   `checkpointJsonBytes`, each category result under `categoryJsonBytes`,
 *   and each key of bindings or evidence is a checker name;
 * - no checker crashes or times out on a hostile site, also on a page or a
 *   document of depth 10 000 and 100 000.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { CategoryResult, Checkpoint, TrainingExposureCheck } from "../src/checkpoint.ts";
import { decodeJson, isJsonArray, isJsonObject } from "../src/json.ts";
import { interpolate } from "../src/messages.ts";
import { isListedReasonCode } from "../src/reason-codes.ts";
import { runScan, type ScanRun } from "../src/scanner.ts";
import { scoreHeadline } from "../src/headline-scoring.ts";
import { version202701 } from "../src/methodology-2027-01.ts";
import {
  categoryJsonBytes,
  checkerKeyBytes,
  checkerKeyCount,
  checkpointJsonBytes,
} from "../src/site-values.ts";
import catalogText from "../../i18n/catalog/scanner.json?raw";
import { catalogGaps, isCatalogGapPattern } from "./registry/catalog-gaps.ts";
import { type HostileSite, hostileFetcher } from "./registry/hostile.ts";
import { jsonSize } from "./support/json.ts";
import { repeat } from "./support/text.ts";

/** The msgids of the scanner catalog of `packages/i18n`. */
const msgids: ReadonlySet<string> = ((): ReadonlySet<string> => {
  const decoded = decodeJson(catalogText);
  const catalog = Result.isSuccess(decoded) ? decoded.success : null;
  const messages = isJsonObject(catalog) ? catalog["messages"] : undefined;
  return new Set(
    Arr.flatMap(isJsonArray(messages) ? messages : [], (entry): ReadonlyArray<string> => {
      const msgid = isJsonObject(entry) ? entry["msgid"] : undefined;
      return typeof msgid === "string" ? [msgid] : [];
    }),
  );
})();

const placeholders: HostileSite = {
  name: "placeholders",
  text: (slot) => `%{name} %{url} %{${slot}} %{reason}`,
};

/** The placeholders site that serves robots.txt and the page with a placeholder in the media type. */
const placeholderTypes: HostileSite = {
  ...placeholders,
  name: "placeholders in media types",
  robotsType: "text/html; x=%{name}",
  pageType: "text/html; x=%{name}",
};

const longText: HostileSite = {
  name: "long values",
  text: (slot) => repeat(`${slot}%{name}`, Math.ceil(20_000 / (slot.length + 7))),
};

const characters: HostileSite = {
  name: "control and surrogate characters",
  text: (slot) => `"\\\u0000\u0007\ud800‮<script>${slot}</script>&amp;\u0085﻿%{x}`,
};

const deepPage = (depth: number): HostileSite => ({
  name: `page of depth ${depth}`,
  text: (slot) => slot,
  page: `<!DOCTYPE html><html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"p","offers":{"@type":"Offer","price":"1"}}</script></head><body>${repeat("<div><a href=/x>", depth)}text${repeat("</a></div>", depth)}</body></html>`,
});

const deepDocument = (depth: number): HostileSite => ({
  name: `document of depth ${depth}`,
  text: (slot) => slot,
  document: `{"openapi":"3.1.0","paths":${repeat('{"a":[', depth)}1${repeat("]}", depth)}}`,
});

const wideList = `[${repeat("0,", 199_999)}0]`;

const wide: HostileSite = {
  name: "wide page and document",
  text: (slot) => slot,
  page: `<!DOCTYPE html><html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"p","offers":{"@type":"Offer","price":"1"}}</script></head><body>${repeat('<a href="/l" rel="service-desc">x</a><form action="/cart"><input name=q></form><h2>t</h2>', 8_000)}</body></html>`,
  // 60 000 keys, and a list of 200 000 items: more than the engine accepts as
  // arguments of one call, so a spread of the list into a call fails.
  document: `{${Arr.join(
    Arr.makeBy(60_000, (index) => `"k${index}":"v"`),
    ",",
  )},"items":${wideList},"openapi":"3.1.0","paths":{"/a":{"parameters":[${wideList}],"get":{"parameters":[${wideList}]}}}}`,
};

/** robots.txt answers 401: RFC 9309 permits crawlers. */
const robotsUnauthorized: HostileSite = {
  name: "robots.txt with status 401",
  text: (slot) => slot,
  robotsStatus: 401,
};

/** robots.txt times out: the result of the robots checkpoints is uncertain. */
const robotsTimeout: HostileSite = {
  name: "robots.txt that times out",
  text: (slot) => slot,
  robotsFailure: "timeout",
};

const errorStatus: HostileSite = {
  name: "error status",
  text: (slot) => `%{name} ${slot}`,
  status: 500,
};

const scanOf = (site: HostileSite, methodologyVersion = "2026-10-30"): Effect.Effect<ScanRun> =>
  runScan("https://example.com", { methodologyVersion, homepageRetryDelayMillis: 0 }).pipe(
    Effect.provide(hostileFetcher(site)),
    Effect.orDie,
  );

interface Problem {
  readonly where: string;
  readonly problem: string;
}

const messageFields = ["name", "details", "recommendation", "why"] as const;

const checkMessages = (where: string, item: Checkpoint | TrainingExposureCheck): Array<Problem> =>
  Arr.flatMap(messageFields, (field): Array<Problem> => {
    const value: unknown = field in item ? Reflect.get(item, field) : undefined;
    return typeof value === "string" &&
      !msgids.has(value) &&
      !catalogGaps.has(value) &&
      !isCatalogGapPattern(value)
      ? [{ where, problem: `${field} is not a msgid: ${Str.slice(value, 0, 80)}` }]
      : [];
  });

/** A binding value with a placeholder must print as text: it stays in the rendered message. */
const checkRendering = (
  where: string,
  item: Checkpoint | TrainingExposureCheck,
): Array<Problem> => {
  const bindings = item.details_bindings ?? {};
  const rendered = interpolate(item.details, bindings);
  return Arr.flatMap(Rec.toEntries(bindings), ([key, value]): Array<Problem> =>
    typeof value === "string" &&
    Str.includes(value, "%{") &&
    Str.includes(item.details, `%{${key}}`) &&
    !Str.includes(rendered, value)
      ? [{ where, problem: `binding ${key} expands as a template` }]
      : [],
  );
};

const checkKeys = (where: string, item: Checkpoint | TrainingExposureCheck): Array<Problem> => {
  const records = [
    item.details_bindings,
    "evidence" in item ? item.evidence : undefined,
    "recommendation_bindings" in item ? item.recommendation_bindings : undefined,
  ];
  const keys = Arr.flatMap(records, (record) => Rec.keys(record ?? {}));
  return [
    ...(keys.length > checkerKeyCount
      ? [{ where, problem: `${keys.length} keys in bindings and evidence` }]
      : []),
    ...Arr.flatMap(keys, (key): Array<Problem> =>
      new TextEncoder().encode(key).length > checkerKeyBytes || !/^[a-z][a-z0-9_]*$/.test(key)
        ? [{ where, problem: `key is not a checker name: ${Str.slice(key, 0, 80)}` }]
        : [],
    ),
  ];
};

const checkCheckpoint = (where: string, item: Checkpoint): Array<Problem> => [
  ...(item.reason_code === undefined ||
  item.reason_code === null ||
  isListedReasonCode(item.reason_code)
    ? []
    : [{ where, problem: `reason code not listed: ${Str.slice(item.reason_code, 0, 120)}` }]),
  ...checkMessages(where, item),
  ...checkRendering(where, item),
  ...checkKeys(where, item),
  ...(jsonSize(item) > checkpointJsonBytes
    ? [{ where, problem: `checkpoint JSON is ${jsonSize(item)} bytes` }]
    : []),
];

const checkCategory = (result: CategoryResult): Array<Problem> => {
  const where = result.category;
  return [
    ...(jsonSize(result) > categoryJsonBytes
      ? [{ where, problem: `category JSON is ${jsonSize(result)} bytes` }]
      : []),
    ...Arr.flatMap(result.checkpoints, (item): Array<Problem> =>
      Str.endsWith(item.id, ".error")
        ? [{ where: `${where} ${item.id}`, problem: `checker failed: ${item.details}` }]
        : // `it.effect` runs on the test clock, so no budget runs out: a probe
          // that gives the timeout checkpoint failed with a defect.
          item.reason_code === "check_timed_out"
          ? [{ where: `${where} ${item.id}`, problem: "probe failed" }]
          : checkCheckpoint(`${where} ${item.id}`, item),
    ),
  ];
};

const problemsOf = (run: ScanRun): Array<Problem> => [
  ...Arr.flatMap(run.categories, checkCategory),
  ...(run.training_exposure === null
    ? [{ where: "training_exposure", problem: "checker timed out" }]
    : Arr.flatMap(run.training_exposure.checks, (check): Array<Problem> => [
        ...checkMessages(`training ${check.id}`, check),
        ...checkRendering(`training ${check.id}`, check),
        ...checkKeys(`training ${check.id}`, check),
        ...(jsonSize(check) > checkpointJsonBytes
          ? [{ where: `training ${check.id}`, problem: `check JSON is ${jsonSize(check)} bytes` }]
          : []),
      ])),
];

describe("registry rules on hostile sites", () => {
  for (const site of [
    placeholders,
    placeholderTypes,
    longText,
    characters,
    wide,
    errorStatus,
    robotsUnauthorized,
    robotsTimeout,
  ]) {
    it.effect(
      `every checker meets the registry rules: ${site.name}`,
      () =>
        Effect.gen(function* () {
          expect(problemsOf(yield* scanOf(site))).toEqual([]);
        }),
      60_000,
    );
  }
});

describe("a site value in a binding prints as text", () => {
  /** The checkpoints that bind a site value with a placeholder, and print it as text. */
  const renderedIds = (run: ScanRun): ReadonlyArray<string> =>
    Arr.flatMap(run.categories, (result) =>
      Arr.flatMap(result.checkpoints, (item): ReadonlyArray<string> => {
        const bindings = item.details_bindings ?? {};
        const rendered = interpolate(item.details, bindings);
        return Arr.some(
          Rec.toEntries(bindings),
          ([key, value]) =>
            typeof value === "string" &&
            Str.includes(value, "%{name}") &&
            Str.includes(item.details, `%{${key}}`) &&
            Str.includes(rendered, value),
        )
          ? [item.id]
          : [];
      }),
    );

  it.effect(
    "1.1, 1.5 and 1.7 and the other checkers bind site text and print %{name} as text",
    () =>
      Effect.gen(function* () {
        const ids = [
          ...renderedIds(yield* scanOf(placeholders)),
          ...renderedIds(yield* scanOf(placeholderTypes)),
        ];
        expect(ids).toEqual(expect.arrayContaining(["1.1", "1.5", "1.7"]));
        const categories = new Set(Arr.map(ids, (id) => Str.split(id, ".")[0]));
        expect([...categories].sort()).toEqual(["1", "2", "3", "4", "5"]);
      }),
    60_000,
  );
});

describe("registry rules on deep input", () => {
  for (const site of [
    deepDocument(10_000),
    deepDocument(100_000),
    deepPage(10_000),
    deepPage(100_000),
  ]) {
    it.effect(
      `no checker crashes or recurses: ${site.name}`,
      () =>
        Effect.gen(function* () {
          expect(problemsOf(yield* scanOf(site))).toEqual([]);
        }),
      60_000,
    );
  }
});

describe("registry rules on hostile sites under 2027-01", () => {
  for (const site of [
    placeholders,
    longText,
    characters,
    errorStatus,
    robotsUnauthorized,
    robotsTimeout,
  ]) {
    it.effect(
      `every checker meets the registry rules and the contract of 2027-01: ${site.name}`,
      () =>
        Effect.gen(function* () {
          const run = yield* scanOf(site, "2027-01");
          expect(problemsOf(run)).toEqual([]);
          const scored = scoreHeadline(version202701, run.categories, run.surfaces);
          expect(scored.diagnostics).toEqual([]);
          expect(scored.outcome.reason).not.toBe("contract_violation");
        }),
      60_000,
    );
  }
});
