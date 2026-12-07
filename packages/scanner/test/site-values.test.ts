import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { byteSize } from "../src/elixir.ts";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "../src/json.ts";
import {
  checkerKeyBytes,
  checkerKeyCount,
  checkpointJsonBytes,
  limitCheckpoint,
  limitJson,
  limitList,
  limitScalar,
  limitText,
  siteValueLimits,
  structureLimits,
  truncationMarker,
} from "../src/site-values.ts";
import { jsonSize, jsonText } from "./support/json.ts";
import { cpuNow } from "@isagentready/test-support/cpu-time";
import { heavyTestTimeout } from "@isagentready/test-support/scaling";

/** A list nested `depth` times around `inner`, built without recursion. */
const nested = (depth: number, inner: JsonValue): JsonValue => {
  let value = inner;
  for (let index = 0; index < depth; index += 1) {
    value = [value];
  }
  return value;
};

/** The number of lists, objects and scalars in a value, counted without recursion. */
const countNodes = (value: JsonValue): number => {
  let count = 0;
  const stack: Array<JsonValue> = [value];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    count += 1;
    if (isJsonArray(item)) {
      stack.push(...item);
    } else if (isJsonObject(item)) {
      stack.push(...Rec.values(item));
    }
  }
  return count;
};

describe("limitText", () => {
  it.each(["url", "description", "name", "errorText"] as const)(
    "keeps a %s at its limit and cuts a longer one at whole code points",
    (kind) => {
      const limit = siteValueLimits[kind];
      const text = Str.repeat("a", limit);
      expect(limitText(text, kind)).toBe(text);
      expect(limitText(`${Str.repeat("a", limit - 1)}€b`, kind)).toBe(
        `${Str.repeat("a", limit - 1)}${truncationMarker}`,
      );
    },
  );

  it("keeps control characters, as the Elixir checkers do", () => {
    expect(limitText("a\u0000b\u009fc", "name")).toBe("a\u0000b\u009fc");
  });

  it("leaves a placeholder in a value as text", () => {
    expect(limitText("%{name}", "name")).toBe("%{name}");
  });
});

describe("limitList", () => {
  it("keeps the first items, each cut to its kind, then the marker", () => {
    const values = Arr.makeBy(siteValueLimits.items + 5, (index) =>
      index === 0 ? Str.repeat("x", 1_000) : String(index),
    );
    const limited = limitList(values, "name");
    expect(limited).toHaveLength(siteValueLimits.items + 1);
    expect(limited[0]).toBe(`${Str.repeat("x", siteValueLimits.name)}${truncationMarker}`);
    expect(limited[siteValueLimits.items]).toBe(truncationMarker);
  });

  it("keeps a list at the item limit as it is", () => {
    const values = Arr.makeBy(siteValueLimits.items, String);
    expect(limitList(values, "name")).toEqual(values);
  });
});

describe("limitScalar", () => {
  it("keeps a number or a boolean and cuts a text", () => {
    expect(limitScalar(5, "name")).toBe(5);
    expect(limitScalar(true, "name")).toBe(true);
    expect(limitScalar([1], "name")).toBeNull();
    expect(limitScalar(undefined, "name")).toBeNull();
    expect(limitScalar(Str.repeat("e", 300), "name")).toBe(
      `${Str.repeat("e", siteValueLimits.name)}${truncationMarker}`,
    );
  });
});

describe("limitJson", () => {
  it("keeps a small value as it is", () => {
    const value = { a: [1, "x", null, true], b: { c: "d" } };
    expect(limitJson(value)).toEqual(value);
  });

  it("cuts a long list after the item limit and adds the marker", () => {
    const limited = limitJson(Arr.range(1, 60));
    expect(limited).toEqual([...Arr.range(1, siteValueLimits.items), truncationMarker]);
  });

  it("cuts an object with many members and adds a marker member", () => {
    const value: Record<string, number> = {};
    for (let index = 0; index < 60; index += 1) {
      value[`k${index}`] = index;
    }
    const limited = limitJson(value);
    expect(isJsonObject(limited) ? Rec.size(limited) : 0).toBe(siteValueLimits.items + 1);
    expect(limited).toMatchObject({ k0: 0, [truncationMarker]: true });
  });

  it("keeps a member named __proto__ as data", () => {
    const decoded = decodeJson('{"__proto__":{"polluted":true}}');
    expect(decoded._tag).toBe("Success");
    const limited = limitJson(decoded._tag === "Success" ? decoded.success : null);
    expect(Object.getOwnPropertyNames(limited)).toEqual(["__proto__"]);
    expect(Reflect.get({}, "polluted")).toBeUndefined();
  });

  it("replaces a list below the depth limit with the marker", () => {
    expect(limitJson(nested(structureLimits.depth + 1, "x"))).toEqual(
      nested(structureLimits.depth, truncationMarker),
    );
  });

  it("walks a very deep value without a stack overflow", () => {
    expect(limitJson(nested(200_000, "x"))).toEqual(
      nested(structureLimits.depth, truncationMarker),
    );
  });

  it(
    "stops at the node limit on a wide and deep value",
    () => {
      let value: JsonValue = "x";
      for (let index = 0; index < 6; index += 1) {
        value = Arr.replicate(value, 50);
      }
      // An absolute cap: the value has 50^6 leaves, so only a walk that stops
      // at the node limit ends in time. The cap bounds the total work of that walk.
      const started = cpuNow();
      const limited = limitJson(value);
      expect(cpuNow() - started).toBeLessThan(2_000);
      expect(countNodes(limited)).toBeLessThanOrEqual(
        structureLimits.nodes + siteValueLimits.items * structureLimits.depth * 2,
      );
    },
    heavyTestTimeout,
  );

  it("cuts long texts to the url limit and long keys to the name limit", () => {
    const long = Str.repeat("x", 5_000);
    expect(limitJson({ list: [long], [long]: 1 })).toEqual({
      list: [`${Str.repeat("x", siteValueLimits.url)}${truncationMarker}`],
      [`${Str.repeat("x", siteValueLimits.name)}${truncationMarker}`]: 1,
    });
  });

  it("replaces each text after the text budget with the marker", () => {
    const text = Str.repeat("t", 1_000);
    const limited = limitJson(Arr.replicate(text, 20));
    const kept = isJsonArray(limited) ? Arr.filter(limited, (item) => item === text) : [];
    expect(kept).toHaveLength(Math.floor(structureLimits.textBytes / byteSize(`"${text}"`)));
  });
});

describe("limitCheckpoint", () => {
  it("shares one budget over the site fields of a checkpoint", () => {
    const text = Str.repeat("v", 2_000);
    const limited = limitCheckpoint({
      id: "1.1",
      observed: { a: text, b: text },
      evidence: { c: text, d: text },
      details_bindings: { e: text },
    });
    const all = Str.split(
      jsonText([limited.observed, limited.evidence, limited.details_bindings]),
      text,
    ).length;
    expect(all - 1).toBe(Math.floor(structureLimits.textBytes / byteSize(`"${text}"`)));
    expect(limited.id).toBe("1.1");
  });

  it("leaves an absent or null field as it is", () => {
    expect(limitCheckpoint({ id: "x", observed: null })).toEqual({ id: "x", observed: null });
    expect(limitCheckpoint({ id: "x", extra: undefined })).toEqual({ id: "x" });
  });

  it("is idempotent", () => {
    const value = {
      observed: { list: Arr.makeBy(80, () => Str.repeat("é", 3_000)) },
      details_bindings: { url: Str.repeat("u", 9_000) },
    };
    const once = limitCheckpoint(value);
    expect(limitCheckpoint(once)).toEqual(once);
  });

  it("keeps the JSON of a hostile checkpoint under the documented bound", () => {
    const hostile = Str.repeat('"\\\u0001\ud800', 3_000);
    const wide: Record<string, JsonValue> = {};
    for (let index = 0; index < 400; index += 1) {
      wide[`${hostile}${index}`] = [
        hostile,
        1e300,
        -1.2345678901234567e-30,
        { [hostile]: hostile },
      ];
    }
    const named: Record<string, JsonValue> = {};
    for (let index = 0; index < 400; index += 1) {
      named[`${Str.repeat("k", checkerKeyBytes - 3)}${index}`] = wide;
    }
    const limited = limitCheckpoint({
      id: "4.20",
      name: "Live endpoint verification",
      status: "pass",
      score: 0,
      max_score: 15,
      details: "%{a}",
      observed: wide,
      evidence: named,
      details_bindings: named,
      recommendation_bindings: named,
    });
    expect(jsonSize(limited)).toBeLessThanOrEqual(checkpointJsonBytes);
  });

  it("keeps the JSON under the bound with the most checker keys", () => {
    // Numbers with many digits and control characters (six bytes each in
    // JSON) give the most bytes for each node and each character of text.
    const number = -1.0000000000000002e-300;
    let tree: JsonValue = Arr.replicate(number, 60);
    for (let level = 0; level < 7; level += 1) {
      tree = Arr.replicate(tree, 60);
    }
    const keys = (prefix: string, count: number, value: (index: number) => JsonValue) =>
      Rec.fromEntries(
        Arr.makeBy(count, (index): readonly [string, JsonValue] => [
          `${Str.repeat(prefix, checkerKeyBytes - 3)}${index}`,
          value(index),
        ]),
      );
    const third = Math.floor(checkerKeyCount / 3);
    const limited = limitCheckpoint({
      details_bindings: keys("k", third, (index) =>
        index < 4 ? Str.repeat("\u0001", 330) : number,
      ),
      evidence: keys("e", third, () => number),
      recommendation_bindings: keys("r", checkerKeyCount - 2 * third, () => number),
      observed: tree,
    });
    expect(jsonSize(limited)).toBeLessThanOrEqual(checkpointJsonBytes);
  });

  it("keeps the keys of the bindings when the budget is spent", () => {
    const long = Str.repeat("x", 3_000);
    const limited = limitCheckpoint({
      observed: Arr.replicate(long, 40),
      details_bindings: { a: long, b: long, c: long, d: long, e: long },
    });
    expect(Rec.keys(limited.details_bindings ?? {})).toEqual(["a", "b", "c", "d", "e"]);
    expect(limited.details_bindings?.["a"]).toBe(
      `${Str.repeat("x", siteValueLimits.url)}${truncationMarker}`,
    );
    expect(limited.details_bindings?.["e"]).toBe(truncationMarker);
  });
});
