/** The timestamps of the API as Phoenix writes them. */
import * as DateTime from "effect/DateTime";
import * as Str from "effect/String";

/**
 * A time of a `utc_datetime_usec` column as Phoenix encodes it: ISO 8601
 * with 6 fraction digits. D1 keeps milliseconds, so the last 3 digits are 0.
 */
export const isoMicros = (millis: number): string =>
  Str.replace(/Z$/u, "000Z")(DateTime.formatIso(DateTime.makeUnsafe(millis)));
