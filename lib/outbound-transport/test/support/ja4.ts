/**
 * The JA4 TLS client fingerprint of one ClientHello record, after the FoxIO
 * specification (https://github.com/FoxIO-LLC/ja4/blob/main/technical_details/JA4.md).
 *
 * JA4 is `a_b_c`:
 * - `a`: `t` (TCP), the highest TLS version, `d` with SNI or `i` without,
 *   the cipher count, the extension count, and the first and last character
 *   of the first ALPN value (`00` without ALPN).
 * - `b`: the first 12 hex digits of the SHA-256 of the sorted cipher list.
 * - `c`: the first 12 hex digits of the SHA-256 of the sorted extension list
 *   without SNI and ALPN, then `_` and the signature algorithms in their order.
 *
 * GREASE values do not count. The parser reads one plain TLS record with
 * one ClientHello, as Node sends it.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";

/** The fields of a ClientHello that JA4 reads, and the offered groups. */
interface ClientHello {
  readonly legacyVersion: number;
  readonly ciphers: ReadonlyArray<number>;
  readonly extensions: ReadonlyArray<number>;
  readonly supportedVersions: ReadonlyArray<number>;
  readonly signatureAlgorithms: ReadonlyArray<number>;
  readonly alpn: ReadonlyArray<string>;
  /** The `supported_groups` list. JA4 does not read it. */
  readonly supportedGroups: ReadonlyArray<number>;
  /** The group of each `key_share` entry. JA4 does not read it. */
  readonly keyShareGroups: ReadonlyArray<number>;
}

const SERVER_NAME = 0x0000;
const SUPPORTED_GROUPS = 0x000a;
const SIGNATURE_ALGORITHMS = 0x000d;
const ALPN = 0x0010;
const SUPPORTED_VERSIONS = 0x002b;
const KEY_SHARE = 0x0033;

const isGrease = (value: number): boolean =>
  (value & 0x0f0f) === 0x0a0a && value >> 8 === (value & 0xff);

const notGrease = (values: ReadonlyArray<number>): Array<number> =>
  Arr.filter(values, (value) => !isGrease(value));

const u8 = (bytes: Buffer, offset: number): number | undefined =>
  offset < bytes.length ? bytes.readUInt8(offset) : undefined;

const u16 = (bytes: Buffer, offset: number): number | undefined =>
  offset + 2 <= bytes.length ? bytes.readUInt16BE(offset) : undefined;

/** A vector with a length prefix of `size` bytes at `offset`, and the offset after it. */
interface Vector {
  readonly body: Buffer;
  readonly next: number;
}

const vector = (bytes: Buffer, offset: number, size: 1 | 2): Vector | undefined => {
  const length = size === 1 ? u8(bytes, offset) : u16(bytes, offset);
  const start = offset + size;
  if (length === undefined || start + length > bytes.length) return undefined;
  return { body: bytes.subarray(start, start + length), next: start + length };
};

/** The 16-bit values of a vector body. Gives `undefined` for an odd length. */
const u16s = (body: Buffer): Array<number> | undefined => {
  if (body.length % 2 !== 0) return undefined;
  const values: Array<number> = [];
  for (let offset = 0; offset < body.length; offset += 2) values.push(body.readUInt16BE(offset));
  return values;
};

/** The items of a vector body, each with its own prefix and an optional 16-bit head. */
const items = <A>(
  body: Buffer,
  read: (offset: number) => { readonly value: A; readonly next: number } | undefined,
): Array<A> | undefined => {
  const values: Array<A> = [];
  let offset = 0;
  while (offset < body.length) {
    const item = read(offset);
    if (item === undefined) return undefined;
    values.push(item.value);
    offset = item.next;
  }
  return values;
};

const alpnNames = (body: Buffer): Array<string> | undefined =>
  items(body, (offset) => {
    const name = vector(body, offset, 1);
    return name === undefined
      ? undefined
      : { value: name.body.toString("latin1"), next: name.next };
  });

const keyShareGroupIds = (body: Buffer): Array<number> | undefined =>
  items(body, (offset) => {
    const group = u16(body, offset);
    const key = vector(body, offset + 2, 2);
    return group === undefined || key === undefined ? undefined : { value: group, next: key.next };
  });

type Fields = Omit<ClientHello, "legacyVersion" | "ciphers" | "extensions">;

const emptyFields: Fields = {
  supportedVersions: [],
  signatureAlgorithms: [],
  alpn: [],
  supportedGroups: [],
  keyShareGroups: [],
};

/** Reads the fields of one extension into `fields`. Gives `undefined` for a malformed body. */
const readExtension = (type: number, data: Buffer, fields: Fields): Fields | undefined => {
  const list = (size: 1 | 2): Buffer | undefined => vector(data, 0, size)?.body;
  const set = <K extends keyof Fields>(key: K, value: Fields[K] | undefined): Fields | undefined =>
    value === undefined ? undefined : { ...fields, [key]: value };
  const map = <A>(body: Buffer | undefined, f: (body: Buffer) => A): A | undefined =>
    body === undefined ? undefined : f(body);
  switch (type) {
    case SUPPORTED_VERSIONS:
      return set("supportedVersions", map(list(1), u16s));
    case SIGNATURE_ALGORITHMS:
      return set("signatureAlgorithms", map(list(2), u16s));
    case SUPPORTED_GROUPS:
      return set("supportedGroups", map(list(2), u16s));
    case ALPN:
      return set("alpn", map(list(2), alpnNames));
    case KEY_SHARE:
      return set("keyShareGroups", map(list(2), keyShareGroupIds));
    default:
      return fields;
  }
};

const handshakeRecord = 0x16;
const clientHelloType = 0x01;
const randomLength = 32;

/** The handshake body of a record with one ClientHello. */
const helloBody = (bytes: Buffer): Buffer | undefined => {
  const record = vector(bytes, 3, 2);
  if (u8(bytes, 0) !== handshakeRecord || record === undefined) return undefined;
  const length = u16(record.body, 2);
  if (u8(record.body, 0) !== clientHelloType || length === undefined) return undefined;
  const size = ((u8(record.body, 1) ?? 0) << 16) | length;
  const body = record.body.subarray(4, 4 + size);
  return body.length === size ? body : undefined;
};

/**
 * Parses a TLS record with a ClientHello. Gives `undefined` for other
 * bytes, a short record or a malformed vector. A ClientHello without an
 * extension block is valid in TLS 1.2.
 */
export const parseClientHello = (record: Uint8Array): ClientHello | undefined => {
  const hello = helloBody(Buffer.from(record));
  if (hello === undefined) return undefined;
  const legacyVersion = u16(hello, 0);
  const session = vector(hello, 2 + randomLength, 1);
  const cipherVector = session === undefined ? undefined : vector(hello, session.next, 2);
  const compression = cipherVector === undefined ? undefined : vector(hello, cipherVector.next, 1);
  if (legacyVersion === undefined || cipherVector === undefined || compression === undefined) {
    return undefined;
  }
  const ciphers = u16s(cipherVector.body);
  if (ciphers === undefined) return undefined;
  const base = { legacyVersion, ciphers };
  if (compression.next === hello.length) return { ...base, extensions: [], ...emptyFields };
  const block = vector(hello, compression.next, 2);
  if (block === undefined || block.next !== hello.length) return undefined;
  const extensions: Array<number> = [];
  let fields: Fields | undefined = emptyFields;
  let offset = 0;
  while (offset < block.body.length && fields !== undefined) {
    const type = u16(block.body, offset);
    const data = vector(block.body, offset + 2, 2);
    if (type === undefined || data === undefined) return undefined;
    extensions.push(type);
    fields = readExtension(type, data.body, fields);
    offset = data.next;
  }
  return fields === undefined ? undefined : { ...base, extensions, ...fields };
};

const versionNames: Readonly<Record<number, string>> = {
  0x0304: "13",
  0x0303: "12",
  0x0302: "11",
  0x0301: "10",
  0x0300: "s3",
};

const hex4 = (value: number): string => Str.padStart(value.toString(16), 4, "0");

const count = (values: ReadonlyArray<number>): string =>
  Str.padStart(String(Math.min(values.length, 99)), 2, "0");

const emptyHash = "000000000000";

const truncatedHash = (text: string): Effect.Effect<string, never, Digest.Digest> =>
  text === ""
    ? Effect.succeed(emptyHash)
    : Effect.flatMap(Effect.service(Digest.Digest), (digest) =>
        Effect.map(digest.digestHex(Digest.sha256, new TextEncoder().encode(text)), (hex) =>
          Str.slice(hex, 0, 12),
        ),
      );

const isAlphanumeric = (character: string): boolean => /^[A-Za-z0-9]$/.test(character);

const firstAndLast = (text: string): string =>
  `${Option.getOrElse(Str.charAt(text, 0), () => "0")}${Option.getOrElse(
    Str.charAt(text, text.length - 1),
    () => "0",
  )}`;

/** The first and last character of the first ALPN value, or of its hex form. */
const alpnPart = (alpn: ReadonlyArray<string>): string => {
  const first = alpn[0] ?? "";
  if (first === "") return "00";
  const ends = firstAndLast(first);
  return Arr.every(Str.split(ends, ""), isAlphanumeric)
    ? ends
    : firstAndLast(Buffer.from(first, "latin1").toString("hex"));
};

const sortedHex = (values: ReadonlyArray<number>): Array<string> =>
  Arr.sort(Arr.map(values, hex4), Order.String);

/** The JA4 fingerprint of a parsed ClientHello. */
export const ja4 = Effect.fnUntraced(function* (
  hello: ClientHello,
): Effect.fn.Return<string, never, Digest.Digest> {
  const ciphers = notGrease(hello.ciphers);
  const extensions = notGrease(hello.extensions);
  const versions = notGrease(hello.supportedVersions);
  const version = versions.length > 0 ? Math.max(...versions) : hello.legacyVersion;
  const a = Arr.join(
    [
      "t",
      versionNames[version] ?? "00",
      extensions.includes(SERVER_NAME) ? "d" : "i",
      count(ciphers),
      count(extensions),
      alpnPart(hello.alpn),
    ],
    "",
  );
  const b = yield* truncatedHash(Arr.join(sortedHex(ciphers), ","));
  const hashed = Arr.join(
    sortedHex(Arr.filter(extensions, (value) => value !== SERVER_NAME && value !== ALPN)),
    ",",
  );
  const algorithms = Arr.join(Arr.map(notGrease(hello.signatureAlgorithms), hex4), ",");
  const c =
    hashed === ""
      ? emptyHash
      : yield* truncatedHash(algorithms === "" ? hashed : `${hashed}_${algorithms}`);
  return `${a}_${b}_${c}`;
});
