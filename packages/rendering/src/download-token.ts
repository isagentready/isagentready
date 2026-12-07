/**
 * The download token of a PDF report. Replaces the Phoenix token of
 * `Scanning.report_download_token/1`, which signed the report id with a
 * lifetime of seven days.
 *
 * Form: `r1.<report id>.<expiry in Unix seconds>.<HMAC-SHA256, base64url>`.
 * The MAC covers a fixed purpose label, the report id and the expiry, so a
 * token of another purpose or with a changed expiry does not verify.
 *
 * - The first key signs. Each key verifies, so a key rotation keeps the
 *   tokens of the old key valid until they expire.
 * - `Expired` comes only after a valid MAC: an unsigned token cannot learn
 *   whether a report id exists.
 * - Web Crypto `verify` compares the MAC in constant time.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Result from "effect/Result";
import { isUuid } from "./keys.ts";

/** Phoenix `max_age`: seven days. */
export const DOWNLOAD_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

/** A secret shorter than this is not a key. */
export const MIN_SECRET_BYTES = 32;

const PURPOSE = "isagentready:report-download:v1";
/** One spelling per token: no leading zero in the expiry. */
const TOKEN = /^r1\.([0-9a-f-]{36})\.(0|[1-9]\d{0,11})\.([A-Za-z0-9_-]{43})$/;

export type TokenCheck =
  | { readonly _tag: "Valid"; readonly reportId: string }
  | { readonly _tag: "Expired"; readonly reportId: string }
  | { readonly _tag: "Invalid" };

const encoder = new TextEncoder();

const importKey = (secret: string): Effect.Effect<CryptoKey> =>
  Effect.promise(() =>
    crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    ),
  );

const message = (reportId: string, expiresAt: number): Uint8Array<ArrayBuffer> =>
  encoder.encode(`${PURPOSE}:${reportId}:${expiresAt}`);

/** Whether a secret is long enough to sign. The Worker uses only such secrets. */
export const usableSecret = (secret: string): boolean =>
  encoder.encode(secret).length >= MIN_SECRET_BYTES;

/** Signs a token for the report that expires `ttlSeconds` after `nowMillis`. */
export const signDownloadToken = (input: {
  readonly secret: string;
  readonly reportId: string;
  readonly nowMillis: number;
  readonly ttlSeconds?: number;
}): Effect.Effect<string> =>
  Effect.gen(function* () {
    const expiresAt =
      Math.floor(input.nowMillis / 1000) + (input.ttlSeconds ?? DOWNLOAD_TOKEN_TTL_SECONDS);
    const key = yield* importKey(input.secret);
    const mac = yield* Effect.promise(() =>
      crypto.subtle.sign("HMAC", key, message(input.reportId, expiresAt)),
    );
    return `r1.${input.reportId}.${expiresAt}.${Base64Url.encode(new Uint8Array(mac))}`;
  });

interface ParsedToken {
  readonly reportId: string;
  readonly expiresAt: number;
  readonly mac: Uint8Array;
}

/** The parts of a token of the right form, or `undefined`. */
const parseToken = (token: string): ParsedToken | undefined => {
  const match = TOKEN.exec(token);
  const [, reportId, expiry, encodedMac] = match ?? [];
  if (
    reportId === undefined ||
    expiry === undefined ||
    encodedMac === undefined ||
    !isUuid(reportId)
  ) {
    return undefined;
  }
  const mac = Base64Url.decode(encodedMac);
  return Result.isSuccess(mac)
    ? { reportId, expiresAt: Number(expiry), mac: mac.success }
    : undefined;
};

/** Whether one of the secrets made the MAC. */
const signedByOne = (secrets: ReadonlyArray<string>, token: ParsedToken): Effect.Effect<boolean> =>
  Effect.map(
    Effect.forEach(secrets, (secret) =>
      Effect.flatMap(importKey(secret), (key) =>
        Effect.promise(() =>
          crypto.subtle.verify(
            "HMAC",
            key,
            new Uint8Array(token.mac),
            message(token.reportId, token.expiresAt),
          ),
        ),
      ),
    ),
    Arr.some((valid) => valid),
  );

/** Checks a token against each secret. */
export const verifyDownloadToken = (input: {
  readonly secrets: ReadonlyArray<string>;
  readonly token: string;
  readonly nowMillis: number;
}): Effect.Effect<TokenCheck> =>
  Effect.gen(function* () {
    const parsed = parseToken(input.token);
    if (parsed === undefined || !(yield* signedByOne(input.secrets, parsed))) {
      return { _tag: "Invalid" } as const;
    }
    return parsed.expiresAt * 1000 <= input.nowMillis
      ? ({ _tag: "Expired", reportId: parsed.reportId } as const)
      : ({ _tag: "Valid", reportId: parsed.reportId } as const);
  });
