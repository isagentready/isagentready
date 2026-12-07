/** Configuration guards for lead link signing and Resend API key validation. */
import { describe, expect, it } from "@effect/vitest";
import { LeadLinks } from "@isagentready/leads/Links";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";
import { leadLinksConfig, resendApiKeyConfig } from "../src/reportMail/config.ts";

const VALID_RING = `k1:${Buffer.from(new Uint8Array(32).fill(7)).toString("base64url")}`;
const VALID_SECRET_KEY_BASE = Str.repeat(64)("a");

const withEnv = (env: Readonly<Record<string, string>>) =>
  ConfigProvider.layer(ConfigProvider.fromUnknown(env));

describe("lead mail configuration", () => {
  it.effect("rejects empty or short SECRET_KEY_BASE", () =>
    Effect.gen(function* () {
      for (const secret of ["", "short", Str.repeat(63)("a")]) {
        const result = yield* Effect.option(leadLinksConfig).pipe(
          Effect.provide(withEnv({ LEAD_LINK_KEYS: VALID_RING, SECRET_KEY_BASE: secret })),
        );
        expect(Option.isNone(result)).toBe(true);
      }
    }),
  );

  it.effect("accepts a 64-byte SECRET_KEY_BASE and reuses one cached LeadLinks instance", () =>
    Effect.gen(function* () {
      const layer = yield* leadLinksConfig.pipe(
        Effect.provide(
          withEnv({ LEAD_LINK_KEYS: VALID_RING, SECRET_KEY_BASE: VALID_SECRET_KEY_BASE }),
        ),
      );
      const first = yield* Effect.service(LeadLinks).pipe(Effect.provide(layer));
      const second = yield* Effect.service(LeadLinks).pipe(Effect.provide(layer));
      expect(second).toBe(first);
    }),
  );

  it.effect("filters blank or malformed RESEND_API_KEY values to None", () =>
    Effect.gen(function* () {
      for (const value of ["", "not-a-resend-key", "re_", "re_bad space"]) {
        const parsed = yield* resendApiKeyConfig.pipe(
          Effect.provide(withEnv({ RESEND_API_KEY: value })),
        );
        expect(Option.isNone(parsed)).toBe(true);
      }
      const valid = yield* resendApiKeyConfig.pipe(
        Effect.provide(withEnv({ RESEND_API_KEY: "re_valid_12345" })),
      );
      expect(Option.map(valid, Redacted.value)).toEqual(Option.some("re_valid_12345"));
    }),
  );
});
