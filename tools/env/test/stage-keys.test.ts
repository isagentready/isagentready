import { describe, expect, it } from "@effect/vitest";
import { parseDigestKeys } from "@isagentready/db/AccessDigests";
import { parseMonitoringSecrets } from "@isagentready/monitoring/Secrets";
import { usableSecret } from "@isagentready/rendering/download-token";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import { GENERATED_KEYS, refusal, stageKeys } from "../src/StageKeys.ts";

/** Different bytes on each call, so that two keys never match. */
const counter = (): ((bytes: number) => Uint8Array) => {
  let next = 0;
  return (bytes) => {
    next += 1;
    return new Uint8Array(bytes).fill(next);
  };
};

describe("stageKeys", () => {
  const keys = Rec.fromEntries(
    stageKeys({ random: counter(), keyId: "k20261203", withSecretKeyBase: true }),
  );
  const value = (name: (typeof GENERATED_KEYS)[number]): string => keys[name] ?? "";

  it("gives each key in the format of its parser", () => {
    expect(Rec.keys(keys)).toEqual([...GENERATED_KEYS]);
    for (const name of [
      "ACCESS_DIGEST_KEYS",
      "LEAD_LINK_KEYS",
      "SITE_AUDIT_ACCESS_KEYS",
    ] as const) {
      expect(Result.isSuccess(parseDigestKeys(value(name)))).toBe(true);
    }
    expect(
      Result.isSuccess(
        parseMonitoringSecrets({
          accessDigestKeys: value("ACCESS_DIGEST_KEYS"),
          linkKeys: value("MONITORING_LINK_KEYS"),
          challengeKey: value("OWNERSHIP_CHALLENGE_KEY"),
          webhookKey: value("WEBHOOK_SECRET_KEY"),
          eventSecretKeys: value("EVENT_SECRET_KEYS"),
        }),
      ),
    ).toBe(true);
    expect(usableSecret(value("REPORT_DOWNLOAD_SECRETS"))).toBe(true);
    expect(value("REPORT_DOWNLOAD_SECRETS")).not.toContain(",");
    // reportMail/config.ts needs at least 64 bytes of text.
    expect(new TextEncoder().encode(value("SECRET_KEY_BASE")).length).toBeGreaterThanOrEqual(64);
    expect(value("INTERNAL_API_SECRET").length).toBeGreaterThanOrEqual(43);
  });

  it("gives a different value to each key", () => {
    const values = Rec.values(keys);
    expect(Arr.dedupe(values).length).toBe(values.length);
  });

  it("leaves SECRET_KEY_BASE out for production", () => {
    const production = stageKeys({ random: counter(), keyId: "k1", withSecretKeyBase: false });
    expect(Arr.map(production, ([name]) => name)).not.toContain("SECRET_KEY_BASE");
  });
});

describe("refusal", () => {
  const valid = {
    title: "example-app preview",
    stage: "preview",
    handshake: "1",
    terminal: false,
  };

  it("lets only the script write the template into a pipe", () => {
    expect(refusal(valid)).toBeUndefined();
    expect(refusal({ ...valid, handshake: "" })).toContain("holds secrets");
    expect(refusal({ ...valid, terminal: true })).toContain("holds secrets");
    expect(refusal({ ...valid, stage: "" })).toContain("usage");
  });
});
