/**
 * The normalized path of a page target. `pageTarget` of the API makes a path
 * with this rule, and the reader of a stored page scan checks a path with it.
 * The browser loads this module, so it must not import `effect/Schema`.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

type PagePath =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly message: string };

/** One byte of a path: a character that the path holds as it is, or a byte of an escape. */
interface PathByte {
  readonly byte: number;
  readonly escaped: boolean;
}

const MAX_PATH_BYTES = 1024;

const INVALID_PATH = "URL has an invalid path";

const PATH_TOO_LONG = "Path is too long (max 1024 characters)";

/** The characters of RFC 3986 `pchar` and `/`, without `%`. A path holds them as they are. */
const PATH_CHARACTER = /^[A-Za-z0-9\-._~!$&'()*+,;=:@/]$/;

/** RFC 3986 `unreserved`: an escape of one of these characters is decoded. */
const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

const HEX_PAIR = /^[0-9A-Fa-f]{2}$/;

/** C0 controls, DEL and C1 controls. */
const isControl = (code: number): boolean => code <= 0x1f || (code >= 0x7f && code <= 0x9f);

/** `codePointAt` gives the code unit itself for a surrogate without its pair. */
const isSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdfff;

const encoder = new TextEncoder();

const escapedBytes = (value: string): ReadonlyArray<PathByte> =>
  Array.from(encoder.encode(value), (byte) => ({ byte, escaped: true }));

/** The bytes of a raw path, or `undefined` for a character or an escape that a path cannot hold. */
const pathBytes = (raw: string): ReadonlyArray<PathByte> | undefined => {
  const bytes: Array<PathByte> = [];
  let index = 0;
  while (index < raw.length) {
    const code = Option.getOrElse(Str.codePointAt(index)(raw), () => 0);
    const char = String.fromCodePoint(code);
    if (code === 0x25) {
      const hex = Str.slice(raw, index + 1, index + 3);
      if (!HEX_PAIR.test(hex)) {
        return undefined;
      }
      bytes.push({ byte: Number.parseInt(hex, 16), escaped: true });
      index += 3;
    } else if (isControl(code) || isSurrogate(code) || code === 0x5c) {
      return undefined;
    } else {
      bytes.push(
        ...(PATH_CHARACTER.test(char) ? [{ byte: code, escaped: false }] : escapedBytes(char)),
      );
      index += char.length;
    }
  }
  return bytes;
};

// Replacement mode: each byte that is not part of well-formed UTF-8 becomes U+FFFD.
const utf8Decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/**
 * Well-formed UTF-8 (no overlong form, no surrogate, nothing above U+10FFFF):
 * the bytes come back unchanged after a decode and an encode.
 */
const isUtf8 = (bytes: ReadonlyArray<PathByte>): boolean => {
  const values = Uint8Array.from(bytes, ({ byte }) => byte);
  const again = encoder.encode(utf8Decoder.decode(values));
  return again.length === values.length && again.every((byte, index) => byte === values[index]);
};

const pathText = ({ byte, escaped }: PathByte): string => {
  const char = String.fromCharCode(byte);
  return escaped && !UNRESERVED.test(char)
    ? `%${Str.padStart(2, "0")(Str.toUpperCase(byte.toString(16)))}`
    : char;
};

/**
 * `remove_dot_segments` of RFC 3986 section 5.2.4 for a path that starts with
 * `/`. An empty segment stays, so a repeated slash stays.
 */
const removeDotSegments = (path: string): string => {
  const segments = Arr.drop(Str.split(path, "/"), 1);
  const output: Array<string> = [];
  Arr.forEach(segments, (segment, index) => {
    const last = index === segments.length - 1;
    if (segment === "..") {
      output.pop();
    }
    if (segment === "." || segment === "..") {
      if (last) {
        output.push("");
      }
      return;
    }
    output.push(segment);
  });
  return `/${Arr.join(output, "/")}`;
};

/**
 * The normal form of a path by the syntax rules of RFC 3986 section 6.2.2:
 * each escape in upper case, an escape of an unreserved character decoded,
 * each other character outside `pchar` escaped as UTF-8, and no dot segment.
 * The letter case, a final slash and a repeated slash stay.
 */
export const pagePath = (raw: string): PagePath => {
  const bytes = pathBytes(raw === "" ? "/" : raw);
  if (bytes === undefined || !isUtf8(bytes)) {
    return { ok: false, message: INVALID_PATH };
  }
  const path = removeDotSegments(Arr.join(Arr.map(bytes, pathText), ""));
  return path.length > MAX_PATH_BYTES ? { ok: false, message: PATH_TOO_LONG } : { ok: true, path };
};
