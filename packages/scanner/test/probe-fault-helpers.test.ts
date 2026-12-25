import { describe, expect, it } from "@effect/vitest";
import {
  elixirCheckerRules,
  isTransient,
  notMeasuredCheckpoint,
  notMeasuredTimeout,
  notMeasuredUnstable,
  probeFaultOf,
} from "../src/checker-rules.ts";
import type { Checkpoint } from "../src/checkpoint.ts";
import {
  BodyTooLarge,
  InvalidCorsProbeOptions,
  InvalidJson,
  InvalidResponse,
  RequestRefused,
  StubFailure,
  TransportError,
  UnexpectedStatus,
  UnsafeProtocolHeaders,
  UnsupportedFetcherOperation,
  transportReasons,
} from "../src/fetch-errors.ts";
import { checkerRules202701 } from "../src/methodology-2027-01.ts";
import { isListedReasonCode } from "../src/reason-codes.ts";
import { reasonMessage } from "../src/reason-messages.ts";

const sampleCheckpoint: Checkpoint = {
  id: "1.3",
  name: "XML Sitemap",
  status: "fail",
  score: 0,
  max_score: 10,
  reason_code: "sitemap_missing",
  details: "No valid XML sitemap found.",
};

describe("not_measured_unstable_response registration", () => {
  it("is listed in reason-codes and has a reason message", () => {
    expect(isListedReasonCode(notMeasuredUnstable)).toBe(true);
    expect(reasonMessage(notMeasuredUnstable)).toEqual({
      msgid: "The site did not give a stable answer, so this was not measured.",
      cause: null,
    });
  });
});

describe("isTransient", () => {
  it("returns true for 408, 429, and 5xx integers", () => {
    for (const status of [408, 429, 500, 502, 503, 504, 599]) {
      expect(isTransient(status), `status ${status}`).toBe(true);
    }
  });

  it("returns false for 2xx, 3xx, other 4xx, and non-integers", () => {
    for (const status of [200, 204, 301, 400, 401, 403, 404, 410, 499, 600, 503.5, Number.NaN]) {
      expect(isTransient(status), `status ${status}`).toBe(false);
    }
  });
});

describe("probeFaultOf", () => {
  it("classifies HTTP response statuses", () => {
    for (const status of [408, 429, 500, 502, 503, 504, 599]) {
      expect(probeFaultOf({ ok: true, value: { status } }), `status ${status}`).toBe("unstable");
    }
    for (const status of [200, 204, 301, 400, 401, 403, 404, 410, 451]) {
      expect(probeFaultOf({ ok: true, value: { status } }), `status ${status}`).toBeUndefined();
    }
  });

  it("classifies every transport reason", () => {
    const expected: Readonly<
      Record<(typeof transportReasons)[number], "timeout" | "unstable" | undefined>
    > = {
      timeout: "timeout",
      etimedout: "timeout",
      closed: "unstable",
      econnreset: "unstable",
      econnaborted: "unstable",
      epipe: "unstable",
      enotconn: "unstable",
      transport_error: "unstable",
      econnrefused: undefined,
      ehostunreach: undefined,
      enetunreach: undefined,
      eaddrnotavail: undefined,
      nxdomain: undefined,
      tls_error: undefined,
    };
    for (const reason of transportReasons) {
      expect(
        probeFaultOf({ ok: false, error: new TransportError({ reason }) }),
        `transport reason ${reason}`,
      ).toBe(expected[reason]);
    }
  });

  it("classifies UnexpectedStatus by transience and leaves non-fault errors undefined", () => {
    expect(probeFaultOf({ ok: false, error: new UnexpectedStatus({ status: 408 }) })).toBe(
      "unstable",
    );
    expect(probeFaultOf({ ok: false, error: new UnexpectedStatus({ status: 429 }) })).toBe(
      "unstable",
    );
    expect(probeFaultOf({ ok: false, error: new UnexpectedStatus({ status: 503 }) })).toBe(
      "unstable",
    );
    expect(
      probeFaultOf({ ok: false, error: new UnexpectedStatus({ status: 404 }) }),
    ).toBeUndefined();
    expect(
      probeFaultOf({ ok: false, error: new UnexpectedStatus({ status: 403 }) }),
    ).toBeUndefined();

    const nonFaults = [
      new BodyTooLarge({ limit: 2_000_000 }),
      new InvalidJson({}),
      new RequestRefused({ reason: "cross_origin_redirect" }),
      new InvalidResponse({ reason: "invalid_content_encoding" }),
      new InvalidCorsProbeOptions({}),
      new UnsafeProtocolHeaders({}),
      new UnsupportedFetcherOperation({}),
      new StubFailure({ reason: "not_found" }),
    ];
    for (const error of nonFaults) {
      expect(probeFaultOf({ ok: false, error }), error._tag).toBeUndefined();
    }
  });
});

describe("notMeasuredCheckpoint", () => {
  it("converts to skip 0/0 with the fault reason code under probeTimeout: not_measured", () => {
    expect(notMeasuredCheckpoint(checkerRules202701, sampleCheckpoint, "timeout")).toEqual({
      ...sampleCheckpoint,
      status: "skip",
      score: 0,
      max_score: 0,
      reason_code: notMeasuredTimeout,
    });
    expect(notMeasuredCheckpoint(checkerRules202701, sampleCheckpoint, "unstable")).toEqual({
      ...sampleCheckpoint,
      status: "skip",
      score: 0,
      max_score: 0,
      reason_code: notMeasuredUnstable,
    });
  });

  it("returns the checkpoint unchanged under probeTimeout: fail", () => {
    const elixir = elixirCheckerRules("2026-10-30");
    expect(notMeasuredCheckpoint(elixir, sampleCheckpoint, "timeout")).toBe(sampleCheckpoint);
    expect(notMeasuredCheckpoint(elixir, sampleCheckpoint, "unstable")).toBe(sampleCheckpoint);
  });
});
