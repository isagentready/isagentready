/** The incremental SHA-256 against Web Crypto, for many lengths and chunk splits. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import { makeSha256, sizePrefix } from "../src/Sha256.ts";

const webCrypto = (bytes: Uint8Array): Effect.Effect<string> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new Uint8Array(bytes))),
    (digest) => Hex.encode(new Uint8Array(digest)),
  );

describe("makeSha256", () => {
  it.effect("gives the Web Crypto digest for every length from 0 to 300 and each chunk size", () =>
    Effect.gen(function* () {
      for (let length = 0; length <= 300; length += 1) {
        const bytes = Uint8Array.from(Arr.makeBy(length, (index) => (index * 31 + length) % 256));
        const expected = yield* webCrypto(bytes);
        for (const size of [1, 7, 63, 64, 65, 1000]) {
          const hash = makeSha256();
          for (let from = 0; from < bytes.length; from += size) {
            hash.update(bytes.subarray(from, from + size));
          }
          expect(Hex.encode(hash.digest()), `${length}/${size}`).toBe(expected);
        }
      }
    }),
  );

  it("writes a size as 8 bytes, big-endian", () => {
    expect(Hex.encode(sizePrefix(0))).toBe("0000000000000000");
    expect(Hex.encode(sizePrefix(26_214_400))).toBe("0000000001900000");
  });
});
