import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import { ACCESS_DIGEST_KEYS, loadAccessDigestKeys } from "../src/config/AccessDigestKeys.ts";

const withSecret = (value: string | undefined) =>
  Effect.provideService(
    ConfigProvider.ConfigProvider,
    ConfigProvider.fromUnknown(value === undefined ? {} : { [ACCESS_DIGEST_KEYS]: value }),
  );

describe("loadAccessDigestKeys", () => {
  it.effect("reads the key ring from its own secret, the first key signing", () =>
    Effect.gen(function* () {
      const secret = Base64Url.encode(new Uint8Array(32).fill(1));
      const ring = yield* loadAccessDigestKeys.pipe(withSecret(`k2:${secret},k1:${secret}`));
      expect(Arr.map(ring.keys, (key) => key.id)).toEqual(["k2", "k1"]);
    }),
  );

  it.effect("fails without the secret and on a bad key list", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(loadAccessDigestKeys.pipe(withSecret(undefined))))._tag).toBe(
        "ConfigError",
      );
      expect((yield* Effect.flip(loadAccessDigestKeys.pipe(withSecret("k1:short"))))._tag).toBe(
        "@isagentready/db/InvalidDigestKeys",
      );
    }),
  );
});
