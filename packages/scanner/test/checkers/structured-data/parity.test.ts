/**
 * Replays the synthetic pages of `oracle.exs` against the port and compares
 * each result with the result of the Elixir checker. Regenerate the fixture
 * with the command at the top of `oracle.exs`.
 *
 * The comparison covers every key of each checkpoint. Pages with malformed
 * nesting have their own block below: there the browser tree of `parse5`
 * and the Mochiweb tree differ.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CategoryResult } from "../../../src/checkpoint.ts";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import { trustPageCandidates } from "../../../src/checkers/structured-data/trust-pages.ts";
import { StubFailure, TransportError } from "../../../src/fetch-errors.ts";
import type { PageResult } from "../../../src/fetcher.ts";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "../../../src/json.ts";
import { mergeUri, newUri, parseUri, uriToString } from "../../../src/uri.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";
import resultsText from "./elixir-results.json?raw";
import { check, elementsOf } from "./support.ts";

type Case = Readonly<Record<string, JsonValue>>;

const decoded = decodeJson(resultsText);
const cases: ReadonlyArray<Case> =
  Result.isSuccess(decoded) && isJsonArray(decoded.success)
    ? Arr.filter(decoded.success, isJsonObject)
    : [];

const text = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");

type StubAnswer = PageResult | TransportError | StubFailure;

const stubAnswer = (page: JsonValue): StubAnswer => {
  if (!isJsonObject(page)) {
    return new StubFailure({ reason: "not_found" });
  }
  if (page["error"] === "timeout") {
    return new TransportError({ reason: "timeout" });
  }
  return {
    status: typeof page["status"] === "number" ? page["status"] : 0,
    final_url: text(page["final_url"]),
    body: text(page["body"]),
    headers: {},
  };
};

/** The random cases of the oracle drop these constant texts to keep the fixture small. */
const constantKeys: ReadonlyArray<string> = ["why", "references", "code_example"];

const encodeResult = Schema.encodeEffect(Schema.fromJsonString(CategoryResult));

/** The result as JSON, as the oracle encodes the Elixir result with Jason. */
const asJson = (result: CategoryResult): JsonValue => {
  const encoded = decodeJson(Effect.runSync(encodeResult(result)));
  return Result.isSuccess(encoded) ? encoded.success : null;
};

const withoutConstants = (result: JsonValue): JsonValue =>
  isJsonObject(result)
    ? Rec.map(result, (value, key) =>
        key === "checkpoints" && isJsonArray(value)
          ? Arr.map(value, (checkpoint) =>
              isJsonObject(checkpoint)
                ? Rec.filter(checkpoint, (_item, name) => !Arr.contains(constantKeys, name))
                : checkpoint,
            )
          : value,
      )
    : result;

const runCheck = (input: Case): JsonValue => {
  const pages = input["pages"];
  const fetcher = isJsonObject(pages)
    ? makeStubFetcher({
        pageSameOrigin: Rec.map(pages, (page: JsonValue) => stubAnswer(page)),
      }).fetcher
    : undefined;
  const result = asJson(check(text(input["url"]), text(input["html"]), fetcher));
  return input["malformed"] === undefined ? result : withoutConstants(result);
};

const merge = (base: string, rel: string, parse: "parse" | "new"): JsonValue => {
  if (parse === "parse") {
    const merged = mergeUri(parseUri(base), parseUri(rel));
    const output = merged === undefined ? undefined : uriToString(merged);
    return output ?? { raised: true };
  }
  const left = newUri(base);
  const right = newUri(rel);
  if (!left.ok || !right.ok) {
    return { invalid: true };
  }
  const merged = mergeUri(left.uri, right.uri);
  const output = merged === undefined ? undefined : uriToString(merged);
  return output ?? { raised: true };
};

const replay = (input: Case): JsonValue => {
  switch (input["kind"]) {
    case "check":
      return runCheck(input);
    case "uri.merge":
      return merge(text(input["base"]), text(input["rel"]), "parse");
    case "uri.merge_new":
      return merge(text(input["base"]), text(input["rel"]), "new");
    case "candidates":
      return Arr.map(
        trustPageCandidates(text(input["base"]), elementsOf(text(input["html"]))),
        (candidate) => [candidate.kind, candidate.url],
      );
    default:
      return null;
  }
};

describe("parity with the Elixir structured data checker", () => {
  it("has the recorded cases", () => {
    expect(cases.length).toBeGreaterThan(900);
  });

  for (const [index, input] of cases.entries()) {
    if (input["malformed"] !== true) {
      it(`case ${index} (${text(input["kind"])})`, () => {
        expect(replay(input)).toEqual(input["result"]);
      });
    }
  }
});

/**
 * Pages with malformed nesting (a heading in a heading, a block in a
 * paragraph, a button in a button). The HTML5 tree builder closes or moves
 * these elements, Mochiweb keeps them. Only the visible FAQ of 2.7 reads the
 * nesting, so every other checkpoint must match. Checkpoint 2.7 can differ,
 * and the browser tree is the correct reference.
 */
describe("parity on malformed nesting", () => {
  const malformed = Arr.filter(cases, (input) => input["malformed"] === true);
  const checkpointsOf = (value: JsonValue): ReadonlyArray<Case> =>
    isJsonObject(value) && isJsonArray(value["checkpoints"])
      ? Arr.filter(value["checkpoints"], isJsonObject)
      : [];
  const except = (value: JsonValue, id: string): ReadonlyArray<Case> =>
    Arr.filter(checkpointsOf(value), (checkpoint) => checkpoint["id"] !== id);
  const faqDifferences = Arr.filter(malformed, (input) => {
    const ported = Arr.findFirst(checkpointsOf(replay(input)), (item) => item["id"] === "2.7");
    const recorded = Arr.findFirst(
      checkpointsOf(input["result"] ?? null),
      (item) => item["id"] === "2.7",
    );
    return ported._tag === "Some" && recorded._tag === "Some"
      ? ported.value["status"] !== recorded.value["status"]
      : true;
  });

  it("has malformed cases", () => {
    expect(malformed.length).toBeGreaterThan(100);
  });

  it("matches every checkpoint except 2.7", () => {
    for (const input of malformed) {
      expect(except(replay(input), "2.7")).toEqual(except(input["result"] ?? null, "2.7"));
    }
  });

  it("differs in 2.7 only on a small share of the malformed pages", () => {
    // Measured on the fixture of 2026-12-02. A large change means a port defect, not the parser.
    expect(faqDifferences.length).toBeLessThan(malformed.length / 10);
  });
});
