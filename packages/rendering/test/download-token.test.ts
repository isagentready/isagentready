import { describe, expect, it } from "@effect/vitest";
import { repeated } from "./support/repeat.ts";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import {
  DOWNLOAD_TOKEN_TTL_SECONDS,
  signDownloadToken,
  usableSecret,
  verifyDownloadToken,
} from "../src/download-token.ts";

const SECRET = repeated("a", 32);
const OTHER = repeated("b", 32);
const REPORT = "0b5b3b9e-6c1f-4c53-9a43-2f7d6b1d8a10";
const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const MAC = repeated("A", 43);

const sign = (secret = SECRET) => signDownloadToken({ secret, reportId: REPORT, nowMillis: NOW });

const verify = (token: string, now = NOW, secrets: ReadonlyArray<string> = [SECRET]) =>
  verifyDownloadToken({ secrets, token, nowMillis: now });

const parts = (token: string): ReadonlyArray<string> => Str.split(".")(token);

describe("download token", () => {
  it.effect("verifies a fresh token", () =>
    Effect.gen(function* () {
      expect(yield* verify(yield* sign())).toEqual({ _tag: "Valid", reportId: REPORT });
    }),
  );

  it.effect("expires after seven days", () =>
    Effect.gen(function* () {
      const token = yield* sign();
      const lastValid = NOW + DOWNLOAD_TOKEN_TTL_SECONDS * 1000 - 1;
      expect((yield* verify(token, lastValid))._tag).toBe("Valid");
      expect(yield* verify(token, lastValid + 1)).toEqual({ _tag: "Expired", reportId: REPORT });
    }),
  );

  it.effect("refuses a token of another key", () =>
    Effect.gen(function* () {
      expect(yield* verify(yield* sign(OTHER))).toEqual({ _tag: "Invalid" });
    }),
  );

  it.effect("verifies with an old key after a rotation", () =>
    Effect.gen(function* () {
      expect((yield* verify(yield* sign(OTHER), NOW, [SECRET, OTHER]))._tag).toBe("Valid");
    }),
  );

  it.effect("refuses a changed report id, expiry or MAC", () =>
    Effect.gen(function* () {
      const [prefix, , expiry, mac] = parts(yield* sign());
      const otherId = "1b5b3b9e-6c1f-4c53-9a43-2f7d6b1d8a10";
      expect(yield* verify(`${prefix}.${otherId}.${expiry}.${mac}`)).toEqual({ _tag: "Invalid" });
      expect(yield* verify(`${prefix}.${REPORT}.${Number(expiry) + 86_400}.${mac}`)).toEqual({
        _tag: "Invalid",
      });
      const flipped = `${Str.slice(0, -2)(mac ?? "")}${Str.endsWith("AA")(mac ?? "") ? "AB" : "AA"}`;
      expect(yield* verify(`${prefix}.${REPORT}.${expiry}.${flipped}`)).toEqual({
        _tag: "Invalid",
      });
    }),
  );

  it.effect("does not tell an expired forged token from an invalid one", () =>
    Effect.gen(function* () {
      expect(yield* verify(`r1.${REPORT}.1.${MAC}`)).toEqual({ _tag: "Invalid" });
    }),
  );

  it.effect.each([
    "",
    "r1",
    `r2.${REPORT}.1.${MAC}`,
    `r1.${Str.toUpperCase(REPORT)}.1.${MAC}`,
    `r1.not-a-uuid-not-a-uuid-not-a-uuid-x.1.${MAC}`,
    `r1.${REPORT}.1.${MAC}A`,
    `r1.${REPORT}.1.${Str.slice(0, 42)(MAC)}=`,
    `r1.${REPORT}.-1.${MAC}`,
    repeated("x", 10_000),
  ])("refuses the malformed token %#", (token) =>
    Effect.gen(function* () {
      expect(yield* verify(token)).toEqual({ _tag: "Invalid" });
    }),
  );

  it("accepts only secrets of at least 32 bytes", () => {
    expect(usableSecret(SECRET)).toBe(true);
    expect(usableSecret("short")).toBe(false);
  });

  it.effect("has one spelling: a zero before the expiry does not verify", () =>
    Effect.gen(function* () {
      const [prefix, id, expiry, mac] = parts(yield* sign());
      expect(yield* verify(`${prefix}.${id}.0${expiry}.${mac}`)).toEqual({ _tag: "Invalid" });
    }),
  );
});
