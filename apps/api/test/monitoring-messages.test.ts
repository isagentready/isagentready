/** The messages of the monitoring queue: the decoder bounds each field, and a log line holds the tag only. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import {
  after,
  decodeMessage,
  encodeMessage,
  MAX_DELAY_SECONDS,
  type MonitoringMessage,
  tagOf,
} from "../src/monitoring/messages.ts";

const id = "4f1c2b9e-0d3a-4c5b-9e8f-1a2b3c4d5e6f";

const samples: ReadonlyArray<MonitoringMessage> = [
  { _tag: "SiteAlarm", siteId: id },
  { _tag: "Evaluate", siteId: id, runId: id },
  { _tag: "Recheck", siteId: id, attempt: 1 },
  { _tag: "EmailDelivery", deliveryId: id },
  { _tag: "WebhookDelivery", deliveryId: id },
  { _tag: "McpDelivery", deliveryId: id, attempt: 2 },
  {
    _tag: "ChannelEmail",
    purpose: "recovery",
    siteId: id,
    channelId: id,
    channelUpdatedAt: 1_700_000_000_000,
    ownershipTokenVersion: 3,
    outboxId: null,
    attempt: 1,
  },
  { _tag: "ScanStart", outboxId: id, scanId: id },
];

describe("the monitoring messages", () => {
  it.effect("encode and decode each message unchanged", () =>
    Effect.gen(function* () {
      for (const message of samples) {
        expect(yield* decodeMessage(yield* encodeMessage(message))).toEqual(message);
      }
    }),
  );

  it.effect("refuse a body that is not a message, or a field outside its bounds", () =>
    Effect.gen(function* () {
      for (const body of [
        undefined,
        "SiteAlarm",
        { _tag: "SiteAlarm" },
        { _tag: "Unknown", siteId: id },
        { _tag: "SiteAlarm", siteId: Str.repeat(65)("x") },
        { _tag: "SiteAlarm", siteId: "" },
        { _tag: "Recheck", siteId: id, attempt: 0 },
        { _tag: "McpDelivery", deliveryId: id, attempt: 101 },
        { _tag: "ChannelEmail", purpose: "other", siteId: id },
      ]) {
        expect(yield* decodeMessage(body)).toBeUndefined();
      }
    }),
  );

  it("bounds the delay of a send to the limit of the queue", () => {
    const message: MonitoringMessage = { _tag: "SiteAlarm", siteId: id };
    expect(after(message, 3_600.2).delaySeconds).toBe(3_601);
    expect(after(message, -5).delaySeconds).toBe(0);
    expect(after(message, 1e9).delaySeconds).toBe(MAX_DELAY_SECONDS);
  });

  it("gives a log line the tag of a body and never a payload value", () => {
    expect(tagOf({ _tag: "SiteAlarm", siteId: "owner@example.com" })).toBe("SiteAlarm");
    expect(tagOf({ _tag: "owner@example.com" })).toBe("unknown");
    expect(tagOf({ _tag: Str.repeat(41)("a") })).toBe("unknown");
    expect(tagOf("iar_session_secret")).toBe("unknown");
    expect(tagOf(null)).toBe("unknown");
  });
});
