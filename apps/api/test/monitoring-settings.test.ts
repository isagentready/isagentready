import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { testHttpBase } from "../src/monitoring/testHttp.ts";
import { loadMonitoringSettings } from "../src/monitoring/settings.ts";

/** A key of 32 bytes in base64url: test material only. */
const key = (id: string): string => `${id}:${Str.repeat(43)("A")}`;

const secrets = {
  ACCESS_DIGEST_KEYS: key("a1"),
  MONITORING_LINK_KEYS: `${key("l2")},${key("l1")}`,
  OWNERSHIP_CHALLENGE_KEY: key("c1"),
  WEBHOOK_SECRET_KEY: key("w1"),
  EVENT_SECRET_KEYS: key("e1"),
  RESEND_API_KEY: "re_test_0123456789",
};

const load = (env: Readonly<Record<string, string>>) =>
  loadMonitoringSettings.pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env)),
  );

describe("the monitoring settings", () => {
  it.effect("parses the five secrets and the defaults", () =>
    Effect.gen(function* () {
      const settings = yield* load(secrets);
      expect(Result.isSuccess(settings.secrets)).toBe(true);
      const parsed = Result.getOrUndefined(settings.secrets);
      expect(parsed?.linkKeys.keys.length).toBe(2);
      expect(parsed?.challengeKey.id).toBe("c1");
      expect(settings.baseUrl).toBe("https://isagentready.com");
      expect(settings.allowHttpWebhooks).toBe(false);
      expect(Option.map(settings.resendApiKey, Redacted.value)).toEqual(
        Option.some("re_test_0123456789"),
      );
    }),
  );

  it.effect("keeps a missing or bad secret as a failure that names it, without its value", () =>
    Effect.gen(function* () {
      const { WEBHOOK_SECRET_KEY: _, ...missing } = secrets;
      const without = yield* load(missing);
      expect(Result.isFailure(without.secrets)).toBe(true);
      expect(Result.isFailure(without.secrets) ? without.secrets.failure.message : "").toBe(
        "WEBHOOK_SECRET_KEY: missing",
      );
      const bad = yield* load({ ...secrets, OWNERSHIP_CHALLENGE_KEY: "c1:short-value" });
      const message = Result.isFailure(bad.secrets) ? bad.secrets.failure.message : "";
      expect(message).toMatch(/^OWNERSHIP_CHALLENGE_KEY: /u);
      expect(message).not.toContain("short-value");
      const two = yield* load({ ...secrets, WEBHOOK_SECRET_KEY: `${key("w2")},${key("w1")}` });
      expect(Result.isFailure(two.secrets) ? two.secrets.failure.message : "").toBe(
        "WEBHOOK_SECRET_KEY: expected exactly one key",
      );
    }),
  );

  it.effect("refuses a missing or malformed RESEND_API_KEY as the other secrets", () =>
    Effect.gen(function* () {
      const { RESEND_API_KEY: _, ...missing } = secrets;
      const without = yield* load(missing);
      expect(Result.isFailure(without.secrets) ? without.secrets.failure.message : "").toBe(
        "RESEND_API_KEY: missing",
      );
      for (const value of [
        "key without prefix",
        "re_with space",
        "re_",
        `re_${Str.repeat(300)("x")}`,
      ]) {
        const bad = yield* load({ ...secrets, RESEND_API_KEY: value });
        const message = Result.isFailure(bad.secrets) ? bad.secrets.failure.message : "";
        expect(message).toBe("RESEND_API_KEY: invalid");
      }
    }),
  );

  it.effect("requires a test stage to redirect mail and DNS requests", () =>
    Effect.gen(function* () {
      const readBase = (env: Readonly<Record<string, string>>) =>
        testHttpBase.pipe(
          Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env)),
        );
      const base = { MONITORING_TEST_HTTP_BASE: "http://localhost:9001" };
      expect(Exit.isFailure(yield* Effect.exit(readBase(base)))).toBe(true);
      expect(yield* readBase({ ...base, ALCHEMY_TEST_STAGE: "test_1" })).toEqual(
        Option.some("http://localhost:9001"),
      );
      expect(yield* readBase({})).toEqual(Option.none());
    }),
  );

  it.effect("allows HTTP webhooks only in a test stage", () =>
    Effect.gen(function* () {
      const flag = { ...secrets, MONITORING_ALLOW_HTTP_WEBHOOKS: "1" };
      expect(Exit.isFailure(yield* Effect.exit(load(flag)))).toBe(true);
      expect((yield* load({ ...flag, ALCHEMY_TEST_STAGE: "test_1" })).allowHttpWebhooks).toBe(true);
      expect((yield* load({ ...secrets, PUBLIC_BASE_URL: "https://x.example/" })).baseUrl).toBe(
        "https://x.example",
      );
    }),
  );
});
