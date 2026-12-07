/**
 * The query parameters of a request as `Plug.Conn.Query.decode/1` gives them
 * to a controller: the last value of a repeated key wins, and a key with
 * brackets (`search[]=x`, `search[a]=x`) makes a list or a map, not a string.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

type Param =
  | { readonly _tag: "Absent" }
  | { readonly _tag: "Text"; readonly value: string }
  /** A list or a map: the controller guards `is_binary/1` see no string. */
  | { readonly _tag: "Structured" };

export interface QueryParams {
  readonly param: (name: string) => Param;
  /** The string value, or `undefined` for an absent or a structured parameter. */
  readonly text: (name: string) => string | undefined;
}

const ABSENT: Param = { _tag: "Absent" };
const STRUCTURED: Param = { _tag: "Structured" };

export const queryParams = (url: URL): QueryParams => {
  const keys = [...url.searchParams.keys()];
  const param = (name: string): Param => {
    if (Arr.some(keys, (key) => Str.startsWith(`${name}[`)(key))) {
      return STRUCTURED;
    }
    return Option.match(Arr.last(url.searchParams.getAll(name)), {
      onNone: () => ABSENT,
      onSome: (value) => ({ _tag: "Text", value }),
    });
  };
  return {
    param,
    text: (name) => {
      const found = param(name);
      return found._tag === "Text" ? found.value : undefined;
    },
  };
};

/**
 * `parse_int/2` of the ranking controllers: the leading integer of the
 * text when it is above 0, otherwise the default. `Integer.parse/1` has no
 * upper bound: a larger number than `Number.MAX_SAFE_INTEGER` is
 * `Number.MAX_SAFE_INTEGER`, and the caller caps it.
 */
export const parsePositiveInt = (value: string | undefined, fallback: number): number => {
  const match = value === undefined ? null : /^([+-]?)0*(\d+)/u.exec(value);
  if (match === null || match[1] === "-" || /^0+$/u.test(match[2] ?? "0")) {
    return fallback;
  }
  const parsed = Number(match[2]);
  return Number.isSafeInteger(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
};
