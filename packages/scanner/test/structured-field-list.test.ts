import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { type BareItem, parseList, trimOws } from "../src/structured-fields.ts";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";

type Row = readonly [
  kind: string,
  value: string,
  params: ReadonlyArray<readonly [string, string, string]>,
];

const itemText = (item: BareItem): string =>
  item.kind === "binary" ? new TextDecoder().decode(item.value) : String(item.value);

const rows = (value: string): ReadonlyArray<Row> | null => {
  const items = parseList(value);
  return items === undefined
    ? null
    : Arr.map(items, (member): Row => [
        member.item.kind,
        itemText(member.item),
        Arr.map(
          Rec.toEntries(member.params),
          ([key, item]) => [key, item.kind, itemText(item)] as const,
        ),
      ]);
};

// Each expectation is `StructuredFieldList.parse/1` on Elixir 1.20.5. A row is
// [kind, value, [[parameter, kind, value]]]. `null` stands for `:error`.
const cases: ReadonlyArray<readonly [string, ReadonlyArray<Row> | null]> = [
  ["", null],
  [" ", null],
  ["a", [["token", "a", []]]],
  [
    "a, b",
    [
      ["token", "a", []],
      ["token", "b", []],
    ],
  ],
  ["a,", null],
  ["a, ,b", null],
  [
    '"x";q=1;r, ?1',
    [
      [
        "string",
        "x",
        [
          ["q", "number", "1"],
          ["r", "boolean", "true"],
        ],
      ],
      ["boolean", "true", []],
    ],
  ],
  [
    "default;q=100;w=60",
    [
      [
        "token",
        "default",
        [
          ["q", "number", "100"],
          ["w", "number", "60"],
        ],
      ],
    ],
  ],
  [
    "1, 2.5, @12",
    [
      ["number", "1", []],
      ["number", "2.5", []],
      ["date", "12", []],
    ],
  ],
  ["a;B=1", null],
  ["a ;q=1", null],
  ["a;q", [["token", "a", [["q", "boolean", "true"]]]]],
  ["a;q=1;q=2", [["token", "a", [["q", "number", "2"]]]]],
  ["é", null],
  ["a b", null],
  ["(a b)", null],
  [
    "  tok  ,  tok2\t",
    [
      ["token", "tok", []],
      ["token", "tok2", []],
    ],
  ],
  [
    ':aGk=:, %"x"',
    [
      ["binary", "hi", []],
      ["display_string", "x", []],
    ],
  ],
];

describe("parseList", () => {
  it.each(cases)("parses %j as Elixir does", (input, expected) => {
    expect(rows(input)).toEqual(expected);
  });

  it("rejects a value above 32 KiB", () => {
    expect(parseList(`a,${Str.repeat("b,", 16_384)}c`)).toBeUndefined();
  });
});

describe("trimOws", () => {
  it("trims spaces and tabs at both ends only", () => {
    expect(trimOws(" \t a b \t ")).toBe("a b");
    expect(trimOws(" \t ")).toBe("");
    expect(trimOws("\na\n")).toBe("\na\n");
  });

  it("preserves inner spaces when trimming optional whitespace", () => {
    expect(trimOws(`a${Str.repeat(" ", 256)}x`)).toBe(`a${Str.repeat(" ", 256)}x`);
  });

  it("trims a value with a long inner space run in linear time", scalingTestOptions, () => {
    // 16 times 2 047 stays below the field limit of 32 768 bytes.
    expectLinearTime(2_047, (size) => `a${Str.repeat(" ", size)}x`, trimOws);
  });
});
