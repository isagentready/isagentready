/**
 * Port of `Isagentready.Outcomes.SearchConsoleEnvelope`: one upload body
 * that holds the two Search Console exports.
 *
 *   IARSC1\n<byte size of Dates.csv>\n<Dates.csv><Filters.csv>
 *
 * The size line must be a whole integer from 1 to the export limit, the
 * filters part must not be empty, and it must be at most the export limit.
 * Elixir wrote both parts to private temporary files; the Worker reads them
 * from memory, so no file is written.
 */
import { searchConsoleMaxBytes } from "./SearchConsole.ts";

const magic = new TextEncoder().encode("IARSC1\n");
const encoder = new TextEncoder();

/** The largest accepted envelope: two exports and the header. */
export const envelopeMaxBytes = 2 * searchConsoleMaxBytes + 64;

/** `pack/2`. */
export const packEnvelope = (dates: Uint8Array, filters: Uint8Array): Uint8Array => {
  const header = encoder.encode(`${dates.length}\n`);
  const body = new Uint8Array(magic.length + header.length + dates.length + filters.length);
  body.set(magic);
  body.set(header, magic.length);
  body.set(dates, magic.length + header.length);
  body.set(filters, magic.length + header.length + dates.length);
  return body;
};

/** `Integer.parse/1` of the whole size line. */
const sizeOf = (line: Uint8Array): number | null => {
  const text = new TextDecoder().decode(line);
  return /^[+-]?[0-9]+$/u.test(text) ? Number(text) : null;
};

/** `split/1`: the two exports, or `null` for `invalid_search_console_envelope`. */
export const unpackEnvelope = (
  envelope: Uint8Array,
): { readonly dates: Uint8Array; readonly filters: Uint8Array } | null => {
  if (envelope.length < magic.length || magic.some((byte, index) => envelope[index] !== byte)) {
    return null;
  }
  const rest = envelope.subarray(magic.length);
  const newline = rest.indexOf(10);
  if (newline === -1) {
    return null;
  }
  const size = sizeOf(rest.subarray(0, newline));
  const payload = rest.subarray(newline + 1);
  if (size === null || size < 1 || size > searchConsoleMaxBytes || payload.length <= size) {
    return null;
  }
  const filters = payload.subarray(size);
  return filters.length <= searchConsoleMaxBytes
    ? { dates: payload.subarray(0, size), filters }
    : null;
};
