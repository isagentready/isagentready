/**
 * IP address values, the text parsers of Erlang `inet` and the Erlang
 * formatter `inet:ntoa/1`.
 *
 * The transport decides with these parsers whether a URL host is an IP
 * literal. The Elixir transport uses `:inet.parse_address/1`, which accepts
 * the short, octal and hexadecimal IPv4 forms (`127.1`, `0x7f.1`). The URI
 * parser uses the strict forms. Each function is a direct port of
 * `inet_parse.erl` (OTP 28), so the same text gives the same address.
 */
import * as Arr from "effect/Array";
import { charCode } from "./Bytes.ts";
import * as Str from "effect/String";

/** An IPv4 address: four octets. */
export interface Ipv4Address {
  readonly family: "inet";
  readonly parts: readonly [number, number, number, number];
}

/** An IPv6 address: eight 16-bit groups. */
export interface Ipv6Address {
  readonly family: "inet6";
  readonly parts: readonly [number, number, number, number, number, number, number, number];
}

export type IpAddress = Ipv4Address | Ipv6Address;

/** Builds an IPv4 address. The caller gives four values from 0 to 255. */
export const ipv4 = (a: number, b: number, c: number, d: number): Ipv4Address => ({
  family: "inet",
  parts: [a, b, c, d],
});

/** Builds an IPv6 address. The caller gives eight values from 0 to 65535. */
export const ipv6 = (
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
  g: number,
  h: number,
): Ipv6Address => ({ family: "inet6", parts: [a, b, c, d, e, f, g, h] });

/** Builds an address from a list of 4 or 8 parts, or returns `undefined`. */
export const fromParts = (parts: ReadonlyArray<number>): IpAddress | undefined => {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = parts;
  if (
    parts.length === 4 &&
    Arr.every(parts, (part) => Number.isInteger(part) && part >= 0 && part <= 255)
  ) {
    return ipv4(a, b, c, d);
  }
  if (
    parts.length === 8 &&
    Arr.every(parts, (part) => Number.isInteger(part) && part >= 0 && part <= 0xffff)
  ) {
    return ipv6(a, b, c, d, e, f, g, h);
  }
  return undefined;
};

/** Two addresses are equal when the family and every part are equal. */
export const equals = (left: IpAddress, right: IpAddress): boolean =>
  left.family === right.family &&
  Arr.every(left.parts, (part, index) => part === right.parts[index]);

// ── Erlang `list_to_integer/2` ───────────────────────────────────────────

const digitValue = (char: string): number => {
  const code = charCode(char);
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 97 && code <= 122) return code - 87;
  if (code >= 65 && code <= 90) return code - 55;
  return 99;
};

/** `erlang:list_to_integer(Chars, Base)`: an optional sign, then one or more digits. */
const listToInteger = (text: string, base: number): number | undefined => {
  const sign = Str.startsWith(text, "-") ? -1 : 1;
  const digits = Str.startsWith(text, "+") || Str.startsWith(text, "-") ? Str.slice(text, 1) : text;
  if (digits === "") return undefined;
  let value = 0;
  for (const char of digits) {
    const digit = digitValue(char);
    if (digit >= base) return undefined;
    value = value * base + digit;
  }
  // `-0` is zero in Erlang. Return a plain zero.
  return value === 0 ? 0 : sign * value;
};

// ── IPv4 (inet_parse:ipv4_address/1 and ipv4strict_address/1) ────────────

interface Field {
  readonly value: number;
  readonly rest: string;
}

const fieldValue = (digits: string, base: number): number | undefined => {
  const value = listToInteger(digits, base);
  return value === undefined || value < 0 ? undefined : value;
};

/** `ipv4_field/4`: reads at most `limit` characters up to a dot or the end. */
const ipv4Field = (
  text: string,
  limit: number,
  prefix: string,
  base: number,
): Field | undefined => {
  let digits = prefix;
  let remaining = limit;
  let index = 0;
  for (;;) {
    const char = text[index];
    if (char === undefined || char === ".") {
      const value = fieldValue(digits, base);
      return value === undefined ? undefined : { value, rest: Str.slice(text, index) };
    }
    if (char === "0" && digits === "") return undefined;
    if (remaining <= 0) return undefined;
    digits += char;
    remaining -= 1;
    index += 1;
  }
};

const stripZeros = (text: string): string => Str.replace(text, /^0+/, "");

/**
 * After a field: the end of the text, or a dot and the next field. `more`
 * reads the next fields. `fields` holds the fields in reverse order.
 */
const continueFields = (
  field: Field,
  fields: ReadonlyArray<number>,
  more: (text: string, fields: ReadonlyArray<number>) => ReadonlyArray<number> | undefined,
): ReadonlyArray<number> | undefined => {
  if (field.rest === "") return [field.value, ...fields];
  if (Str.startsWith(field.rest, ".") && field.rest.length > 1) {
    return more(Str.slice(field.rest, 1), [field.value, ...fields]);
  }
  return undefined;
};

/** The syntax of one relaxed field: `0x` hexadecimal, `0` octal, or decimal. */
const fieldSyntax = (
  text: string,
): readonly [rest: string, prefix: string, base: number, limit: number] => {
  if (Str.startsWith(text, "0x") || Str.startsWith(text, "0X"))
    return [stripZeros(Str.slice(text, 2)), "", 16, 8];
  if (Str.startsWith(text, "0")) return [stripZeros(Str.slice(text, 1)), "0", 8, 11];
  return [text, "", 10, 10];
};

/** `ipv4_addr/2`: the fields in reverse order, or `undefined`. */
const relaxedFields = (
  text: string,
  fields: ReadonlyArray<number>,
): ReadonlyArray<number> | undefined => {
  if (text !== "" && fields.length === 4) return undefined;
  const [rest, prefix, base, limit] = fieldSyntax(text);
  const field = ipv4Field(rest, limit, prefix, base);
  return field === undefined ? undefined : continueFields(field, fields, relaxedFields);
};

const octets = (value: number, count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, index) => Math.floor(value / 256 ** (count - 1 - index)) % 256);

/**
 * `ipv4_addr/1`: one form for each field count. The last field fills the
 * remaining octets. `fields` holds the fields in reverse order.
 */
const relaxedForms: ReadonlyArray<
  (fields: ReadonlyArray<number>) => ReadonlyArray<number> | undefined
> = [
  ([last = 0]) => (last < 2 ** 32 ? octets(last, 4) : undefined),
  ([last = 0, second = 0]) =>
    last < 2 ** 24 && second < 256 ? [second, ...octets(last, 3)] : undefined,
  ([last = 0, second = 0, third = 0]) =>
    last < 2 ** 16 && second < 256 && third < 256 ? [third, second, ...octets(last, 2)] : undefined,
  (fields) => (Arr.every(fields, (field) => field < 256) ? Arr.reverse(fields) : undefined),
];

/** `inet:parse_ipv4_address/1`. Accepts the short, octal and hexadecimal forms. */
export const parseIpv4 = (text: string): Ipv4Address | undefined => {
  const fields = relaxedFields(text, []);
  const form = fields === undefined ? undefined : relaxedForms[fields.length - 1];
  const parts = form === undefined || fields === undefined ? undefined : form(fields);
  return parts === undefined ? undefined : fromIpv4Parts(parts);
};

const fromIpv4Parts = (parts: ReadonlyArray<number>): Ipv4Address | undefined => {
  const address = fromParts(parts);
  return address?.family === "inet" ? address : undefined;
};

/** `ipv4strict_addr/2`: the fields in reverse order, or `undefined`. */
const strictFields = (
  text: string,
  fields: ReadonlyArray<number>,
): ReadonlyArray<number> | undefined => {
  if (text !== "" && fields.length === 4) return undefined;
  if (text === "0") return [0, ...fields];
  if (Str.startsWith(text, "0.")) return strictFields(Str.slice(text, 2), [0, ...fields]);
  const field = ipv4Field(text, 3, "", 10);
  return field === undefined ? undefined : continueFields(field, fields, strictFields);
};

/** `inet:parse_ipv4strict_address/1`. Requires four decimal fields. */
export const parseIpv4Strict = (text: string): Ipv4Address | undefined => {
  const fields = strictFields(text, []);
  if (fields === undefined || fields.length !== 4 || !Arr.every(fields, (field) => field < 256)) {
    return undefined;
  }
  const [d = 0, c = 0, b = 0, a = 0] = fields;
  return ipv4(a, b, c, d);
};

// ── IPv6 (inet_parse:ipv6strict_address/1) ───────────────────────────────

interface Hex {
  readonly digits: string;
  readonly rest: string;
}

/** `hex/1`: one to four hexadecimal digits. */
const hex = (text: string): Hex | undefined => {
  const match = /^[0-9a-fA-F]{1,4}/.exec(text);
  return match === null ? undefined : { digits: match[0], rest: Str.slice(text, match[0].length) };
};

const hexToInt = (digits: string): number => Number.parseInt(digits, 16);

const zeros = (count: number): ReadonlyArray<number> => Array.from({ length: count }, () => 0);

/** `ipv6_addr_done/3`. `head` and `tail` are in reading order. */
const done = (
  head: ReadonlyArray<number>,
  tail: ReadonlyArray<number>,
  count: number,
): Ipv6Address | undefined => fromIpv6Parts([...head, ...zeros(8 - count), ...tail]);

const fromIpv6Parts = (parts: ReadonlyArray<number>): Ipv6Address | undefined => {
  const address = fromParts(parts);
  return address?.family === "inet6" ? address : undefined;
};

/** `ipv6_addr_done/4`: an IPv4 tail adds two groups. */
const doneWithIpv4 = (
  head: ReadonlyArray<number>,
  tail: ReadonlyArray<number>,
  count: number,
  text: string,
): Ipv6Address | undefined => {
  const embedded = parseIpv4Strict(text);
  if (embedded === undefined) return undefined;
  const [a, b, c, d] = embedded.parts;
  return done(head, [...tail, a * 256 + b, c * 256 + d], count + 2);
};

/** `dec16/1`: a decimal scope id up to 65535. */
const dec16 = (text: string): number | undefined => {
  let value = 0;
  for (const char of text) {
    if (char < "0" || char > "9") return undefined;
    value = value * 10 + (charCode(char) - 48);
    if (value > 0xffff) return undefined;
  }
  return value;
};

/** `ipv6_addr_scope/5`: the scope id of the text after `%`. An interface name is scope 0. */
const scopeId = (scope: string): number | undefined => {
  if (scope === "") return 0;
  return Str.startsWith(scope, "0") ? dec16(Str.slice(scope, 1)) : 0;
};

/** Link-local and link-local multicast take a scope. */
const isScopable = (group: number | undefined): boolean => group === 0xfe80 || group === 0xff02;

/** `ipv6_addr_scope/4`: the scope id goes into the second group. */
const scoped = (
  scope: string,
  head: ReadonlyArray<number>,
  tail: ReadonlyArray<number>,
  count: number,
): Ipv6Address | undefined => {
  const id = scopeId(scope);
  if (id === undefined) return undefined;
  const [first] = head;
  if (head.length === 1 && count <= 7 && isScopable(first))
    return done([first ?? 0, id], tail, count + 1);
  const [prefix, second, ...others] = [...head, ...zeros(8 - count), ...tail];
  return isScopable(prefix) && second === 0
    ? fromIpv6Parts([prefix ?? 0, id, ...others])
    : undefined;
};

/** The state of the IPv6 parser after one group of hexadecimal digits. */
interface Gap {
  readonly digits: string;
  readonly rest: string;
  readonly head: ReadonlyArray<number>;
  readonly tail: ReadonlyArray<number>;
  readonly count: number;
  /** The groups with the new group: `head` before the `::`, `tail` after it. */
  readonly next: ReadonlyArray<number>;
}

/**
 * One clause of `ipv6_addr/3` or `ipv6_addr/4`: the text after the group
 * (equal to `separator`, or starting with it), the allowed group counts, and
 * the next step.
 */
type GapRule = readonly [
  separator: string,
  exact: boolean,
  minCount: number,
  maxCount: number,
  step: (gap: Gap) => Ipv6Address | undefined,
];

/** The first clause that matches decides, as in Erlang. */
const applyGapRules = (rules: ReadonlyArray<GapRule>, gap: Gap): Ipv6Address | undefined => {
  const rule = Arr.findFirst(
    rules,
    ([separator, exact, minCount, maxCount]) =>
      (exact ? gap.rest === separator : Str.startsWith(gap.rest, separator)) &&
      gap.count >= minCount &&
      gap.count <= maxCount,
  );
  return rule._tag === "Some" ? rule.value[4](gap) : undefined;
};

/** `ipv6_addr/3`: groups before a `::`. */
const beforeGapRules: ReadonlyArray<GapRule> = [
  ["%", false, 7, 7, (gap) => scoped(Str.slice(gap.rest, 1), gap.next, [], gap.count + 1)],
  ["", true, 7, 7, (gap) => fromIpv6Parts(gap.next)],
  ["::%", false, 0, 6, (gap) => scoped(Str.slice(gap.rest, 3), gap.next, [], gap.count + 1)],
  ["::", true, 0, 6, (gap) => done(gap.next, [], gap.count + 1)],
  ["::", false, 0, 5, (gap) => afterGap(hex(Str.slice(gap.rest, 2)), gap.next, [], gap.count + 1)],
  [":", false, 0, 6, (gap) => beforeGap(hex(Str.slice(gap.rest, 1)), gap.next, gap.count + 1)],
  [".", false, 6, 6, (gap) => doneWithIpv4(gap.head, [], gap.count, gap.digits + gap.rest)],
];

/** `ipv6_addr/4`: groups after a `::`. */
const afterGapRules: ReadonlyArray<GapRule> = [
  ["%", false, 0, 6, (gap) => scoped(Str.slice(gap.rest, 1), gap.head, gap.next, gap.count + 1)],
  ["", true, 0, 6, (gap) => done(gap.head, gap.next, gap.count + 1)],
  [
    ":",
    false,
    0,
    5,
    (gap) => afterGap(hex(Str.slice(gap.rest, 1)), gap.head, gap.next, gap.count + 1),
  ],
  [".", false, 0, 5, (gap) => doneWithIpv4(gap.head, gap.tail, gap.count, gap.digits + gap.rest)],
];

const beforeGap = (
  group: Hex | undefined,
  head: ReadonlyArray<number>,
  count: number,
): Ipv6Address | undefined =>
  group === undefined
    ? undefined
    : applyGapRules(beforeGapRules, {
        ...group,
        head,
        tail: [],
        count,
        next: [...head, hexToInt(group.digits)],
      });

const afterGap = (
  group: Hex | undefined,
  head: ReadonlyArray<number>,
  tail: ReadonlyArray<number>,
  count: number,
): Ipv6Address | undefined =>
  group === undefined
    ? undefined
    : applyGapRules(afterGapRules, {
        ...group,
        head,
        tail,
        count,
        next: [...tail, hexToInt(group.digits)],
      });

/** `inet:parse_ipv6strict_address/1`. Rejects a plain IPv4 text. */
export const parseIpv6Strict = (text: string): Ipv6Address | undefined => {
  if (text === "::") return done([], [], 0);
  if (Str.startsWith(text, "::")) return afterGap(hex(Str.slice(text, 2)), [], [], 0);
  return beforeGap(hex(text), [], 0);
};

/** `inet:parse_address/1`: the relaxed IPv4 forms first, then strict IPv6. */
export const parseAddress = (text: string): IpAddress | undefined =>
  parseIpv4(text) ?? parseIpv6Strict(text);

// ── inet:ntoa/1 ──────────────────────────────────────────────────────────

const dotted = (group: number): string => `${Math.floor(group / 256)}.${group % 256}`;

const hexGroups = (groups: ReadonlyArray<number>): string =>
  Arr.join(
    Arr.map(groups, (group) => group.toString(16)),
    ":",
  );

interface ZeroRun {
  readonly start: number;
  readonly length: number;
}

/**
 * The `ntoa/2` to `ntoa/5` scan of `inet_parse`: the first run of at least
 * two zero groups wins, and a later run replaces it only when it is longer.
 */
const longestZeroRun = (groups: ReadonlyArray<number>): ZeroRun | undefined => {
  let best: ZeroRun | undefined;
  let index = 0;
  while (index < groups.length) {
    if (groups[index] === 0 && groups[index + 1] === 0) {
      let end = index;
      while (groups[end] === 0) end += 1;
      const run = { start: index, length: end - index };
      if (best === undefined || run.length > best.length) best = run;
      index = end;
    } else {
      index += 1;
    }
  }
  return best;
};

const compress = (groups: ReadonlyArray<number>): string => {
  const run = longestZeroRun(groups);
  if (run === undefined) return hexGroups(groups);
  return `${hexGroups(groups.slice(0, run.start))}::${hexGroups(groups.slice(run.start + run.length))}`;
};

/** Whether `parts` starts with `prefix`. */
export const hasPrefix = (parts: ReadonlyArray<number>, prefix: ReadonlyArray<number>): boolean =>
  Arr.every(prefix, (part, index) => parts[index] === part);

/** The `ntoa/1` clauses for an IPv4 address in the last two groups. */
const embeddedIpv4Text = (parts: ReadonlyArray<number>): string | undefined => {
  const [, , , , , , g = 0, h = 0] = parts;
  if (hasPrefix(parts, [0, 0, 0, 0, 0, 0, 0, 0])) return "::";
  if (hasPrefix(parts, [0, 0, 0, 0, 0, 0, 0, 1])) return "::1";
  if (hasPrefix(parts, [0, 0, 0, 0, 0, 0])) return `::${dotted(g)}.${dotted(h)}`;
  if (hasPrefix(parts, [0, 0, 0, 0, 0, 0xffff])) return `::ffff:${dotted(g)}.${dotted(h)}`;
  return undefined;
};

/** `inet:ntoa/1`: the text form that the recordings and the logs use. */
export const format = (address: IpAddress): string => {
  if (address.family === "inet") return Arr.join(Arr.map(address.parts, String), ".");
  const parts = address.parts;
  const embedded = embeddedIpv4Text(parts);
  if (embedded !== undefined) return embedded;
  const [first, scope, ...rest] = parts;
  // A link-local scope id prints after `%0`, as `inet:ntoa/1` does.
  return isScopable(first) && scope !== 0
    ? `${compress([first, 0, ...rest])}%0${scope}`
    : compress(parts);
};
