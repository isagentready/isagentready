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

/** The fields of a ClientHello that JA4 reads. */
interface ClientHello {
  readonly legacyVersion: number;
  readonly ciphers: ReadonlyArray<number>;
  readonly extensions: ReadonlyArray<number>;
  readonly supportedVersions: ReadonlyArray<number>;
  readonly signatureAlgorithms: ReadonlyArray<number>;
  readonly alpn: ReadonlyArray<string>;
}

const SERVER_NAME = 0x0000;
const ALPN = 0x0010;
const SIGNATURE_ALGORITHMS = 0x000d;
const SUPPORTED_VERSIONS = 0x002b;

const isGrease = (value: number): boolean =>
  (value & 0x0f0f) === 0x0a0a && value >> 8 === (value & 0xff);

const notGrease = (values: ReadonlyArray<number>): Array<number> =>
  Arr.filter(values, (value) => !isGrease(value));

/** The 16-bit values in `length` bytes from `start`. */
const u16List = (bytes: Buffer, start: number, length: number): Array<number> =>
  Arr.makeBy(Math.floor(length / 2), (index) => bytes.readUInt16BE(start + index * 2));

/** The protocol names of an ALPN extension body that starts at `start`. */
const alpnValues = (bytes: Buffer, start: number, end: number): Array<string> => {
  const values: Array<string> = [];
  let offset = start + 2;
  while (offset < end) {
    const length = bytes.readUInt8(offset);
    values.push(bytes.toString("latin1", offset + 1, offset + 1 + length));
    offset += 1 + length;
  }
  return values;
};

const handshakeRecord = 0x16;
const clientHelloType = 0x01;

/** Parses a TLS record with a ClientHello. Gives `undefined` for other bytes. */
export const parseClientHello = (record: Uint8Array): ClientHello | undefined => {
  const bytes = Buffer.from(record);
  // Record header (5 bytes), then the handshake header (4 bytes).
  if (bytes.length < 9 || bytes.readUInt8(0) !== handshakeRecord) return undefined;
  if (bytes.readUInt8(5) !== clientHelloType) return undefined;
  const end = Math.min(bytes.length, 5 + bytes.readUInt16BE(3));
  const legacyVersion = bytes.readUInt16BE(9);
  let offset = 9 + 2 + 32;
  offset += 1 + bytes.readUInt8(offset);
  const cipherLength = bytes.readUInt16BE(offset);
  const ciphers = u16List(bytes, offset + 2, cipherLength);
  offset += 2 + cipherLength;
  offset += 1 + bytes.readUInt8(offset);
  const extensionsEnd = Math.min(end, offset + 2 + bytes.readUInt16BE(offset));
  offset += 2;
  const extensions: Array<number> = [];
  let supportedVersions: Array<number> = [];
  let signatureAlgorithms: Array<number> = [];
  let alpn: Array<string> = [];
  while (offset + 4 <= extensionsEnd) {
    const type = bytes.readUInt16BE(offset);
    const length = bytes.readUInt16BE(offset + 2);
    const data = offset + 4;
    extensions.push(type);
    if (type === SUPPORTED_VERSIONS) {
      supportedVersions = u16List(bytes, data + 1, bytes.readUInt8(data));
    }
    if (type === SIGNATURE_ALGORITHMS) {
      signatureAlgorithms = u16List(bytes, data + 2, bytes.readUInt16BE(data));
    }
    if (type === ALPN) alpn = alpnValues(bytes, data, data + length);
    offset = data + length;
  }
  return { legacyVersion, ciphers, extensions, supportedVersions, signatureAlgorithms, alpn };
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
