/**
 * Port of `Isagentready.Scanning.Checkers.LinkHeader`: a bounded RFC 8288
 * `Link` header parser.
 *
 * Each link-value gives the trimmed target, the lowercase relation types, the
 * `anchor` parameter and all parameters. Parameter names are lowercase. The
 * first value of a repeated parameter wins. A value that is neither a token
 * nor a quoted string is `invalidValue`. An `anchor` without a value is also
 * `invalidValue`.
 */
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import { byteSize, downcase, trim } from "./elixir.ts";
import { splitHeaderSegments } from "./header-segments.ts";
import { asciiSpace } from "./regex.ts";

/** The `:invalid` atom of the Elixir parser. It encodes to the string `"invalid"`. */
export const invalidValue = { _tag: "Invalid" } as const;
export type InvalidValue = typeof invalidValue;

export type LinkValue = string | InvalidValue;

export interface Link {
  readonly target: string;
  readonly rels: ReadonlyArray<string>;
  readonly anchor: LinkValue | undefined;
  readonly params: ReadonlyMap<string, LinkValue>;
}

const maxHeaderBytes = 32_768;
const defaultMaxEntries = 100;
const parameterPattern = new RegExp(
  `^([!#$%&'*+.^_\`|~0-9A-Za-z-]+)${asciiSpace}*=${asciiSpace}*([\\s\\S]*)$`,
);
const tokenPattern = /^[!#$%&'*+.^_`|~0-9A-Za-z:-]+$/;
const linkValuePattern = new RegExp(`^${asciiSpace}*<([^>]*)>([\\s\\S]*)$`);
const bareAnchorPattern = new RegExp(`^anchor${asciiSpace}*\\n?$`, "i");

const decodeValue = (raw: string): LinkValue => {
  const value = trim(raw);
  if (Str.startsWith(value, '"') && Str.endsWith(value, '"') && byteSize(value) >= 2) {
    return Str.replace(Str.slice(value, 1, -1), /\\([\s\S])/g, "$1");
  }
  return tokenPattern.test(value) ? value : invalidValue;
};

const parseParameters = (parameters: string): ReadonlyMap<string, LinkValue> => {
  const params = new Map<string, LinkValue>();
  for (const parameter of Arr.map(splitHeaderSegments(parameters, ";"), trim)) {
    const match = parameterPattern.exec(parameter);
    if (match !== null) {
      const name = downcase(match[1] ?? "");
      if (!params.has(name)) {
        params.set(name, decodeValue(match[2] ?? ""));
      }
    } else if (bareAnchorPattern.test(parameter) && !params.has("anchor")) {
      params.set("anchor", invalidValue);
    }
  }
  return params;
};

const relationTypes = (value: LinkValue | undefined): ReadonlyArray<string> =>
  typeof value === "string"
    ? Arr.map(
        Arr.filter(Str.split(value, new RegExp(`${asciiSpace}+`)), (part) => part !== ""),
        downcase,
      )
    : [];

const parseLinkValue = (value: string): ReadonlyArray<Link> => {
  const match = linkValuePattern.exec(value);
  if (match === null) {
    return [];
  }
  const params = parseParameters(match[2] ?? "");
  return [
    {
      target: trim(match[1] ?? ""),
      rels: relationTypes(params.get("rel")),
      anchor: params.get("anchor"),
      params,
    },
  ];
};

/**
 * `LinkHeader.parse/2`: parses one `Link` header value. An oversized value
 * returns no links. `maxEntries` caps the link-values taken from the value.
 */
export const parseLinkHeader = (
  value: unknown,
  options: { readonly maxEntries?: number } = {},
): ReadonlyArray<Link> => {
  if (typeof value !== "string" || byteSize(value) > maxHeaderBytes) {
    return [];
  }
  return Arr.flatMap(
    splitHeaderSegments(value, ",").slice(0, options.maxEntries ?? defaultMaxEntries),
    parseLinkValue,
  );
};

type HeaderPairs = ReadonlyArray<readonly [string, unknown]>;

const isHeaderPairs = (
  headers: HeaderPairs | Readonly<Record<string, unknown>>,
): headers is HeaderPairs => Arr.isArray(headers);

/**
 * `LinkHeader.from_headers/2`: parses every `Link` header of a header map or
 * a list of header pairs. The name matches case-insensitively.
 */
export const linksFromHeaders = (
  headers: HeaderPairs | Readonly<Record<string, unknown>>,
  options: { readonly maxEntries?: number } = {},
): ReadonlyArray<Link> => {
  const pairs: ReadonlyArray<readonly [string, unknown]> = isHeaderPairs(headers)
    ? headers
    : Rec.toEntries(headers);
  return Arr.flatMap(pairs, ([key, value]) =>
    typeof value === "string" && downcase(key) === "link" ? parseLinkHeader(value, options) : [],
  );
};
