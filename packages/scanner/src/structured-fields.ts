/**
 * Ports of `StructuredFieldParser`, `StructuredFieldDictionary` and
 * `StructuredFieldList`: bounded RFC 9651 bare items, dictionaries and lists
 * for the scanner checkers.
 *
 * The Elixir parser works on bytes. The dictionary accepts ASCII input only,
 * so a scan by UTF-16 code unit gives the same result. A display string
 * decodes percent-escaped bytes and must give valid UTF-8.
 */
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { isAscii } from "./elixir.ts";
import { emptyRecord, setOwn } from "./record.ts";
import { decodeUtf8 } from "./utf8.ts";

export type BareItem =
  | { readonly kind: "token"; readonly value: string }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "number"; readonly value: string }
  | { readonly kind: "date"; readonly value: string }
  | { readonly kind: "binary"; readonly value: Uint8Array }
  | { readonly kind: "display_string"; readonly value: string };

export type DictionaryItem =
  | BareItem
  | { readonly kind: "inner_list"; readonly value: ReadonlyArray<BareItem> };

/** A parsed item and the input after it, or `undefined` for `:error`. */
export type ItemParse<A> = { readonly item: A; readonly rest: string } | undefined;

// Each pattern matches a prefix only. The rest of the input is a slice after the match, so
// a parse step does not scan the rest of the value, and a dictionary parses in linear time.
const tokenPattern = /^([A-Za-z*][A-Za-z0-9_!#$%&'*+.^`|~:/-]*)/;
const decimalPattern = /^(-?[0-9]{1,12}\.[0-9]{1,3})/;
const integerPattern = /^(-?[0-9]{1,15})/;
const datePattern = /^@(-?[0-9]{1,15})/;

/** The input after a prefix match. */
const after = (input: string, match: RegExpExecArray): string => Str.slice(input, match[0].length);
const base64Pattern = /^[A-Za-z0-9+/]*={0,2}\n?$/;

// `parse_string/2`: string characters 0x20-0x21, 0x23-0x5B, 0x5D-0x7E, or an escaped `"` or `\`.
const stringPattern = /^((?:[ !#-[\]-~]|\\["\\])*)"/;

const parseString = (input: string): ItemParse<BareItem> => {
  const match = stringPattern.exec(input);
  if (match === null) {
    return undefined;
  }
  const value = Str.replace(match[1] ?? "", /\\(["\\])/g, "$1");
  return { item: { kind: "string", value }, rest: after(input, match) };
};

// `parse_display_string/2`: characters 0x20-0x21, 0x23-0x24, 0x26-0x7E, or `%` with two lowercase hex digits.
const displayStringPattern = /^((?:[ !#$&-~]|%[0-9a-f]{2})*)"/;
const displayPart = /%([0-9a-f]{2})|[\s\S]/g;

const parseDisplayString = (input: string): ItemParse<BareItem> => {
  const match = displayStringPattern.exec(input);
  if (match === null) {
    return undefined;
  }
  const bytes = Arr.map(Array.from(Str.matchAll(match[1] ?? "", displayPart)), (part) =>
    part[1] === undefined
      ? Option.getOrElse(Str.charCodeAt(part[0], 0), () => 0)
      : Number.parseInt(part[1], 16),
  );
  const decoded = decodeUtf8(Uint8Array.from(bytes));
  return decoded === undefined
    ? undefined
    : { item: { kind: "display_string", value: decoded }, rest: after(input, match) };
};

const base64Values: ReadonlyMap<string, number> = new Map(
  Arr.map(
    Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"),
    (character, index) => [character, index],
  ),
);

/** `Base.decode64(encoded, padding: false)`. */
const decodeBase64 = (encoded: string): Uint8Array | undefined => {
  const unpadded = Str.replace(encoded, /=+$/, "");
  if (unpadded.length % 4 === 1 || !/^[A-Za-z0-9+/]*$/.test(unpadded)) {
    return undefined;
  }
  const bytes: Array<number> = [];
  let buffer = 0;
  let bits = 0;
  for (const character of unpadded) {
    buffer = (buffer << 6) | (base64Values.get(character) ?? 0);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  // Elixir ignores non-zero unused bits in the last character: `QR` decodes to `A`.
  return Uint8Array.from(bytes);
};

const isValidBase64Shape = (encoded: string): boolean => {
  if (!base64Pattern.test(encoded)) {
    return false;
  }
  const unpadded = Str.replace(encoded, /=+$/, "");
  const padding = encoded.length - unpadded.length;
  const remainder = unpadded.length % 4;
  if (remainder === 1) {
    return false;
  }
  switch (padding) {
    case 0:
      return true;
    case 1:
      return encoded.length % 4 === 0 && remainder === 3;
    case 2:
      return encoded.length % 4 === 0 && remainder === 2;
    default:
      return false;
  }
};

const binaryPattern = /^([^:]*):/;

const parseBinary = (input: string): ItemParse<BareItem> => {
  const match = binaryPattern.exec(input);
  if (match === null) {
    return undefined;
  }
  const encoded = match[1] ?? "";
  if (!isValidBase64Shape(encoded)) {
    return undefined;
  }
  const decoded = decodeBase64(encoded);
  return decoded === undefined
    ? undefined
    : { item: { kind: "binary", value: decoded }, rest: after(input, match) };
};

/** `StructuredFieldParser.parse_bare_item/1`. */
export const parseBareItem = (input: string): ItemParse<BareItem> => {
  if (Str.startsWith(input, '"')) {
    return parseString(Str.slice(input, 1));
  }
  if (Str.startsWith(input, "?0")) {
    return { item: { kind: "boolean", value: false }, rest: Str.slice(input, 2) };
  }
  if (Str.startsWith(input, "?1")) {
    return { item: { kind: "boolean", value: true }, rest: Str.slice(input, 2) };
  }
  if (Str.startsWith(input, '%"')) {
    return parseDisplayString(Str.slice(input, 2));
  }
  if (Str.startsWith(input, ":")) {
    return parseBinary(Str.slice(input, 1));
  }
  const date = datePattern.exec(input);
  if (date !== null) {
    return { item: { kind: "date", value: date[1] ?? "" }, rest: after(input, date) };
  }
  const decimal = decimalPattern.exec(input) ?? integerPattern.exec(input);
  if (decimal !== null) {
    return { item: { kind: "number", value: decimal[1] ?? "" }, rest: after(input, decimal) };
  }
  const token = tokenPattern.exec(input);
  if (token !== null) {
    return { item: { kind: "token", value: token[1] ?? "" }, rest: after(input, token) };
  }
  return undefined;
};

const isOws = (character: string | undefined): boolean => character === " " || character === "\t";

/** Removes leading spaces and tabs. Each removed character costs one step. */
const trimLeadingOws = (value: string): string => {
  let start = 0;
  while (isOws(value[start])) {
    start += 1;
  }
  return Str.slice(value, start);
};

/** `StructuredFieldParser.trim_ows/1`: removes leading and trailing spaces and tabs. */
export const trimOws = (value: string): string => {
  // A regex `[ \t]+$` retries from each space of a long inner run, so it takes
  // quadratic time. Two loops read each character at most once.
  let start = 0;
  let end = value.length;
  while (start < end && (value[start] === " " || value[start] === "\t")) {
    start += 1;
  }
  while (end > start && (value[end - 1] === " " || value[end - 1] === "\t")) {
    end -= 1;
  }
  return Str.slice(value, start, end);
};

/** `StructuredFieldParser.trim_spaces/1`: removes leading spaces only. */
export const trimSpaces = (value: string): string => Str.replace(value, /^ +/, "");

// ── Dictionary ────────────────────────────────────────────────────────────

const maxFieldBytes = 32_768;
const booleanTrue: BareItem = { kind: "boolean", value: true };
const keyPattern = /^([a-z*][a-z0-9_.*-]*)/;

type Parameters = {
  readonly params: Readonly<Record<string, BareItem>>;
  readonly rest: string;
};

/** One `;key` or `;key=value` pair after the `;`. The value of a bare key is boolean true. */
const parseParameter = (
  input: string,
): { readonly key: string; readonly item: BareItem; readonly rest: string } | undefined => {
  const trimmed = trimSpaces(input);
  const match = keyPattern.exec(trimmed);
  if (match === null) {
    return undefined;
  }
  const key = match[1] ?? "";
  const remaining = after(trimmed, match);
  if (!Str.startsWith(remaining, "=")) {
    return { key, item: booleanTrue, rest: remaining };
  }
  const value = parseBareItem(Str.slice(remaining, 1));
  return value === undefined ? undefined : { key, item: value.item, rest: value.rest };
};

/** `parse_parameters/2`: `;key` or `;key=value` pairs. The last value of a repeated key wins. */
const parseParameters = (input: string): Parameters | undefined => {
  const params = emptyRecord<BareItem>();
  let rest = input;
  while (Str.startsWith(rest, ";")) {
    const parameter = parseParameter(Str.slice(rest, 1));
    if (parameter === undefined) {
      return undefined;
    }
    setOwn(params, parameter.key, parameter.item);
    rest = parameter.rest;
  }
  return { params, rest };
};

const innerList = (items: ReadonlyArray<BareItem>, rest: string): ItemParse<DictionaryItem> => ({
  item: { kind: "inner_list", value: items },
  rest: Str.slice(rest, 1),
});

/** One item of an inner list with its parameters, and the input after them. */
const innerItem = (input: string): ItemParse<BareItem> => {
  const parsed = parseBareItem(input);
  const tail = parsed === undefined ? undefined : parseParameters(parsed.rest);
  return parsed === undefined || tail === undefined
    ? undefined
    : { item: parsed.item, rest: tail.rest };
};

/** `parse_inner_list/2` after `(`: items separated by spaces, then `)`. */
const parseInnerList = (input: string): ItemParse<DictionaryItem> => {
  const items: Array<BareItem> = [];
  let rest = trimSpaces(input);
  while (!Str.startsWith(rest, ")")) {
    const parsed = innerItem(rest);
    if (parsed === undefined || !/^[ )]/.test(parsed.rest)) {
      return undefined;
    }
    items.push(parsed.item);
    rest = Str.startsWith(parsed.rest, ")") ? parsed.rest : trimSpaces(Str.slice(parsed.rest, 1));
  }
  return innerList(items, rest);
};

/** A member value after `=`: an inner list or a bare item, then parameters. */
const memberValue = (value: string): ItemParse<DictionaryItem> => {
  const parsed = Str.startsWith(value, "(")
    ? parseInnerList(Str.slice(value, 1))
    : parseBareItem(value);
  const tail = parsed === undefined ? undefined : parseParameters(parsed.rest);
  return parsed === undefined || tail === undefined
    ? undefined
    : { item: parsed.item, rest: tail.rest };
};

/** `parse_member/1`: a key, then `=value`, parameters, or nothing (boolean true). */
const parseMember = (
  input: string,
): { readonly key: string; readonly item: DictionaryItem; readonly rest: string } | undefined => {
  const match = keyPattern.exec(input);
  if (match === null) {
    return undefined;
  }
  const key = match[1] ?? "";
  const remaining = after(input, match);
  if (Str.startsWith(remaining, "=")) {
    const parsed = memberValue(Str.slice(remaining, 1));
    return parsed === undefined ? undefined : { key, item: parsed.item, rest: parsed.rest };
  }
  const tail = Str.startsWith(remaining, ";") ? parseParameters(remaining)?.rest : remaining;
  return tail === undefined ? undefined : { key, item: booleanTrue, rest: tail };
};

/**
 * `StructuredFieldDictionary.parse/1`: an RFC 9651 dictionary. The whole
 * dictionary fails when one member is invalid. The last value of a repeated
 * key wins. Returns `undefined` for `:error`.
 */
export const parseDictionary = (value: string): ReadonlyMap<string, DictionaryItem> | undefined => {
  if (!isAscii(value) || value.length > maxFieldBytes) {
    return undefined;
  }
  const dictionary = new Map<string, DictionaryItem>();
  let rest = trimSpaces(value);
  while (rest !== "") {
    const member = parseMember(rest);
    if (member === undefined) {
      return undefined;
    }
    dictionary.set(member.key, member.item);
    // Only leading whitespace is trimmed here: a trimmed tail would read the whole rest
    // for each member. A tail of only whitespace is empty after the leading trim too.
    const next = trimLeadingOws(member.rest);
    if (next === "") {
      return dictionary;
    }
    if (!Str.startsWith(next, ",")) {
      return undefined;
    }
    rest = trimLeadingOws(Str.slice(next, 1));
    if (rest === "") {
      return undefined;
    }
  }
  return dictionary;
};

// ── List ─────────────────────────────────────────────────────────────────

/** One list member: a bare item and its parameters. */
export interface ListItem {
  readonly item: BareItem;
  readonly params: Readonly<Record<string, BareItem>>;
}

/**
 * `StructuredFieldList.parse/1`: the members of a list in order. The whole
 * list fails when one member is invalid, when the list is empty, or when a
 * comma has no member after it. Returns `undefined` for `:error`.
 */
export const parseList = (value: string): ReadonlyArray<ListItem> | undefined => {
  if (value.length > maxFieldBytes || !isAscii(value)) {
    return undefined;
  }
  const items: Array<ListItem> = [];
  let rest = trimOws(value);
  if (rest === "") {
    return undefined;
  }
  while (true) {
    const parsed = parseBareItem(rest);
    const parameters = parsed === undefined ? undefined : parseParameters(parsed.rest);
    if (parsed === undefined || parameters === undefined) {
      return undefined;
    }
    items.push({ item: parsed.item, params: parameters.params });
    const tail = trimOws(parameters.rest);
    if (tail === "") {
      return items;
    }
    if (!Str.startsWith(tail, ",")) {
      return undefined;
    }
    rest = trimOws(Str.slice(tail, 1));
    if (rest === "") {
      return undefined;
    }
  }
};
