/**
 * The policy of the outbound host object: a closed list of purposes, and
 * each purpose fixes the calls, the method, the headers and the limits. A
 * caller can narrow a limit, never widen it.
 */
import { describe, expect, it } from "@effect/vitest";
import { CALLBACK_REQUEST_OPTIONS } from "@isagentready/monitoring/McpWebhook";
import { PROOF_REQUEST_OPTIONS } from "@isagentready/monitoring/Ownership";
import { WEBHOOK_REQUEST_OPTIONS } from "@isagentready/monitoring/Webhook";
import { CRAWLER_SOURCE_REQUEST_OPTIONS, crawlerSourceUrls } from "@isagentready/outcomes/sources";
import type { TransportOptions } from "@isagentready/outbound-transport";
import { toWireOptions, type WireCall } from "@isagentready/outbound-transport/wire";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { checkCall, type RefusalReason } from "../src/outbound/policy.ts";
import { type OutboundPurpose, PURPOSE_LIMITS } from "../src/outbound/purposes.ts";

const hook = "https://hooks.example/a";

const wire = (options: TransportOptions): NonNullable<ReturnType<typeof toWireOptions>> =>
  toWireOptions(options) ?? {};

const post = (options: TransportOptions, url = hook): WireCall => ({
  _tag: "Request",
  url,
  method: "POST",
  options: wire(options),
});

const refusal = (purpose: unknown, call: WireCall): RefusalReason | undefined => {
  const result = checkCall(purpose, call);
  return Result.isFailure(result) ? result.failure : undefined;
};

const accepted = (purpose: unknown, call: WireCall): WireCall => {
  const result = checkCall(purpose, call);
  expect(Result.isFailure(result) ? result.failure : "accepted").toBe("accepted");
  return Result.isSuccess(result) ? result.success : call;
};

const signedHeaders: ReadonlyArray<readonly [string, string]> = [
  ["content-type", "application/json"],
  ["x-isagentready-event-id", "e-1"],
  ["x-isagentready-timestamp", "1700000000"],
  ["x-isagentready-signature", "v1=00"],
];

const standardHeaders: ReadonlyArray<readonly [string, string]> = [
  ["content-type", "application/json"],
  ["webhook-id", "e-1"],
  ["webhook-timestamp", "1700000000"],
  ["webhook-signature", "v1,AA=="],
  ["x-mcp-subscription-id", "s-1"],
];

describe("the purposes of the outbound host", () => {
  it("refuses a call without a known purpose", () => {
    const call = post({ ...WEBHOOK_REQUEST_OPTIONS, headers: signedHeaders });
    expect(refusal("shell", call)).toBe("unknown_purpose");
    expect(refusal(undefined, call)).toBe("unknown_purpose");
    expect(refusal("__proto__", call)).toBe("unknown_purpose");
  });

  it("accepts each call of the monitoring code with its own options", () => {
    const cases: ReadonlyArray<readonly [OutboundPurpose, WireCall]> = [
      [
        "webhook_delivery",
        post({ ...WEBHOOK_REQUEST_OPTIONS, body: "{}", headers: signedHeaders }),
      ],
      ["channel_check", post({ ...WEBHOOK_REQUEST_OPTIONS, body: "{}", headers: signedHeaders })],
      ["channel_check", { _tag: "ValidateUrl", url: hook, options: {} }],
      [
        "ownership_file",
        {
          _tag: "Request",
          url: "https://owner.example/.well-known/isagentready-verification.txt",
          method: "GET",
          options: wire(PROOF_REQUEST_OPTIONS),
        },
      ],
      [
        "callback_check",
        post({
          ...CALLBACK_REQUEST_OPTIONS,
          body: "{}",
          readResponseBody: "success",
          headers: standardHeaders,
        }),
      ],
      [
        "mcp_event_delivery",
        post({
          ...CALLBACK_REQUEST_OPTIONS,
          body: "{}",
          readResponseBody: false,
          headers: standardHeaders,
        }),
      ],
      ...Arr.map(crawlerSourceUrls, (url): readonly [OutboundPurpose, WireCall] => [
        "crawler_sources",
        {
          _tag: "Request",
          url,
          method: "GET",
          options: wire(CRAWLER_SOURCE_REQUEST_OPTIONS),
        },
      ]),
    ];
    for (const [purpose, call] of cases) {
      expect(refusal(purpose, call)).toBeUndefined();
    }
  });

  it("sets the limits of the purpose equal to the options of the monitoring code", () => {
    const pick = (options: {
      readonly connectTimeoutMillis?: number;
      readonly receiveTimeoutMillis?: number;
      readonly totalTimeoutMillis?: number | null;
      readonly maxBodySize?: number;
    }) => ({
      connectTimeoutMillis: options.connectTimeoutMillis,
      receiveTimeoutMillis: options.receiveTimeoutMillis,
      totalTimeoutMillis: options.totalTimeoutMillis,
      maxBodySize: options.maxBodySize,
    });
    const limits = (purpose: OutboundPurpose) => pick(PURPOSE_LIMITS[purpose]);
    expect(limits("webhook_delivery")).toEqual(pick(WEBHOOK_REQUEST_OPTIONS));
    expect(PURPOSE_LIMITS.webhook_delivery.maxRequestBodySize).toBe(
      WEBHOOK_REQUEST_OPTIONS.maxRequestBodySize,
    );
    expect(PURPOSE_LIMITS.webhook_delivery.readResponseBody).toBe(
      WEBHOOK_REQUEST_OPTIONS.readResponseBody,
    );
    expect(limits("ownership_file")).toEqual(pick(PROOF_REQUEST_OPTIONS));
    expect(limits("callback_check")).toEqual(pick(CALLBACK_REQUEST_OPTIONS));
    expect(PURPOSE_LIMITS.callback_check.maxRequestBodySize).toBe(
      CALLBACK_REQUEST_OPTIONS.maxRequestBodySize,
    );
    expect(limits("mcp_event_delivery")).toEqual(pick(CALLBACK_REQUEST_OPTIONS));
    expect(PURPOSE_LIMITS.crawler_sources.connectTimeoutMillis).toBe(
      CRAWLER_SOURCE_REQUEST_OPTIONS.connectTimeoutMillis,
    );
    expect(PURPOSE_LIMITS.crawler_sources.receiveTimeoutMillis).toBe(
      CRAWLER_SOURCE_REQUEST_OPTIONS.receiveTimeoutMillis,
    );
    expect(PURPOSE_LIMITS.crawler_sources.maxBodySize).toBe(
      CRAWLER_SOURCE_REQUEST_OPTIONS.maxBodySize,
    );
    expect(PURPOSE_LIMITS.crawler_sources.readResponseBody).toBe(true);
  });

  it("fills each limit that the caller leaves out from the purpose", () => {
    const call = accepted("ownership_file", {
      _tag: "Request",
      url: "https://owner.example/.well-known/isagentready-verification.txt",
      method: "GET",
      options: {},
    });
    expect(call.options).toEqual({
      connectTimeoutMillis: 3_000,
      receiveTimeoutMillis: 5_000,
      totalTimeoutMillis: 10_000,
      maxBodySize: 16_384,
      maxRequestBodySize: 0,
      maxRedirects: 0,
      maxRetries: 0,
      readResponseBody: true,
      sameOrigin: "https://owner.example/.well-known/isagentready-verification.txt",
      allowHttpsDowngrade: false,
      headers: [],
    });
  });

  it("restricts ownership reads to the proof file", () => {
    for (const suffix of ["/", "/.well-known/isagentready-verification.txt?view=full"]) {
      expect(
        refusal("ownership_file", {
          _tag: "Request",
          method: "GET",
          url: `https://owner.example${suffix}`,
          options: {},
        }),
      ).toBe("invalid_url");
    }
  });

  it("restricts crawler source reads to the five official registry URLs", () => {
    for (const url of [
      "https://example.com/crawlers.json",
      "https://openai.com/gptbot.json?extra=1",
      "https://openai.com:8443/gptbot.json",
      "https://developers.google.com/crawling/ipranges/other.json",
    ]) {
      expect(
        refusal("crawler_sources", {
          _tag: "Request",
          method: "GET",
          url,
          options: {},
        }),
        url,
      ).toBe("invalid_url");
    }
    expect(
      refusal("crawler_sources", {
        _tag: "Request",
        method: "GET",
        url: "http://openai.com/gptbot.json",
        options: {},
      }),
    ).toBe("scheme_not_allowed");
    expect(
      refusal("crawler_sources", {
        _tag: "Request",
        method: "POST",
        url: "https://openai.com/gptbot.json",
        options: {},
      }),
    ).toBe("method_not_allowed");
    expect(
      refusal("crawler_sources", {
        _tag: "Request",
        method: "GET",
        url: "https://openai.com/gptbot.json",
        options: { headers: [["authorization", "Bearer x"]] },
      }),
    ).toBe("header_not_allowed");
    expect(
      refusal("crawler_sources", {
        _tag: "ValidateUrl",
        url: "https://openai.com/gptbot.json",
        options: {},
      }),
    ).toBe("call_not_allowed");
  });

  it("keeps a limit that the caller narrows", () => {
    const call = accepted(
      "webhook_delivery",
      post({ totalTimeoutMillis: 2_000, maxBodySize: 10, headers: signedHeaders }),
    );
    expect(call.options.totalTimeoutMillis).toBe(2_000);
    expect(call.options.maxBodySize).toBe(10);
    expect(call.options.connectTimeoutMillis).toBe(5_000);
  });

  it("refuses a limit that the caller widens", () => {
    const widened: ReadonlyArray<TransportOptions> = [
      { maxBodySize: 65_537 },
      { maxRequestBodySize: 1_000_000 },
      { connectTimeoutMillis: 60_000 },
      { receiveTimeoutMillis: 60_000 },
      { totalTimeoutMillis: 60_000 },
      { totalTimeoutMillis: null },
      { maxRetries: 1 },
      { maxRedirects: 1 },
      { readResponseBody: true },
      { readResponseBody: "success" },
      { allowHttpsDowngrade: true },
    ];
    for (const options of widened) {
      expect(refusal("webhook_delivery", post(options))).toBe("limit_exceeded");
    }
    expect(refusal("callback_check", post({ readResponseBody: true }))).toBe("limit_exceeded");
  });

  it("never follows a redirect to another host", () => {
    expect(refusal("webhook_delivery", post({ sameOrigin: "https://elsewhere.example/" }))).toBe(
      "limit_exceeded",
    );
    const call = accepted("webhook_delivery", post({ sameOrigin: "https://hooks.example/other" }));
    expect(call.options.maxRedirects).toBe(0);
    expect(call.options.sameOrigin).toBe(hook);
  });

  it("refuses a header that the purpose does not need", () => {
    expect(refusal("webhook_delivery", post({ headers: [["authorization", "Bearer x"]] }))).toBe(
      "header_not_allowed",
    );
    expect(refusal("webhook_delivery", post({ headers: [["webhook-id", "e-1"]] }))).toBe(
      "header_not_allowed",
    );
    expect(refusal("callback_check", post({ headers: signedHeaders }))).toBe("header_not_allowed");
    const ownership: WireCall = {
      _tag: "Request",
      url: "https://owner.example/.well-known/isagentready-verification.txt",
      method: "GET",
      options: { headers: [["cookie", "a=b"]] },
    };
    expect(refusal("ownership_file", ownership)).toBe("header_not_allowed");
    expect(
      refusal("webhook_delivery", post({ headers: [["Content-Type", "application/json"]] })),
    ).toBeUndefined();
  });

  it("refuses a call, a method or a scheme that the purpose does not use", () => {
    expect(refusal("webhook_delivery", { _tag: "ValidateUrl", url: hook, options: {} })).toBe(
      "call_not_allowed",
    );
    expect(refusal("channel_check", { _tag: "ResolveDestination", url: hook, options: {} })).toBe(
      "call_not_allowed",
    );
    expect(refusal("channel_check", { _tag: "TcpReachable", url: hook, options: {} })).toBe(
      "call_not_allowed",
    );
    expect(
      refusal("webhook_delivery", { _tag: "Request", url: hook, method: "GET", options: {} }),
    ).toBe("method_not_allowed");
    expect(
      refusal("ownership_file", {
        _tag: "Request",
        url: "http://owner.example/.well-known/isagentready-verification.txt",
        method: "GET",
        options: {},
      }),
    ).toBe("scheme_not_allowed");
    expect(refusal("callback_check", post({}, "http://hooks.example/a"))).toBe(
      "scheme_not_allowed",
    );
    expect(
      refusal("ownership_file", {
        _tag: "Request",
        url: "https://owner.example:8443/.well-known/isagentready-verification.txt",
        method: "GET",
        options: {},
      }),
    ).toBe("invalid_url");
    expect(refusal("webhook_delivery", post({}, "not a url"))).toBe("invalid_url");
  });
});
