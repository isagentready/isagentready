import { describe, expect, it } from "@effect/vitest";
import { OutboundTransport as PinnedTransport } from "@isagentready/outbound-transport";
import {
  BodyTooLarge,
  CrossOriginRedirect,
  InvalidContentEncoding,
  InvalidContentLength,
  InvalidTotalTimeout,
  PrivateAddress,
  RedirectRefused,
  type RequestError,
  TransportError,
  UnsupportedContentEncoding,
} from "@isagentready/outbound-transport/errors";
import { RequestRefused } from "@isagentready/scanner/fetch-errors";
import { OutboundTransport as ScannerTransport } from "@isagentready/scanner/fetcher";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { scannerTransportLayer, toFetchError } from "../src/scan/transportAdapter.ts";

const failureOf = (error: RequestError) => Effect.flip(toFetchError(error));

describe("toFetchError", () => {
  it.effect("maps each refusal to the RequestRefused reason of the Elixir atom", () =>
    Effect.gen(function* () {
      expect(yield* failureOf(new PrivateAddress())).toMatchObject({ reason: "private_ip" });
      expect(yield* failureOf(new CrossOriginRedirect())).toMatchObject({
        reason: "cross_origin_redirect",
      });
      expect(
        yield* failureOf(new RedirectRefused({ reason: "cross_site_redirect" })),
      ).toMatchObject({
        _tag: "@isagentready/scanner/RequestRefused",
        reason: "cross_site_redirect",
      });
    }),
  );

  it.effect("keeps the fields of the body, response and transport errors", () =>
    Effect.gen(function* () {
      expect(yield* failureOf(new BodyTooLarge({ limit: 2_000_000 }))).toMatchObject({
        _tag: "@isagentready/scanner/BodyTooLarge",
        limit: 2_000_000,
      });
      expect(yield* failureOf(new InvalidContentLength())).toMatchObject({
        reason: "invalid_content_length",
      });
      expect(yield* failureOf(new InvalidContentEncoding())).toMatchObject({
        reason: "invalid_content_encoding",
      });
      expect(yield* failureOf(new UnsupportedContentEncoding({ encoding: "br" }))).toMatchObject({
        reason: "unsupported_content_encoding",
      });
      expect(yield* failureOf(new TransportError({ reason: "nxdomain" }))).toMatchObject({
        _tag: "@isagentready/scanner/TransportError",
        reason: "nxdomain",
      });
    }),
  );

  it.effect("makes an input that the fetcher never sends a defect", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(toFetchError(new InvalidTotalTimeout()));
      expect(Exit.hasDies(exit)).toBe(true);
      const unknownReason = yield* Effect.exit(
        toFetchError(new RedirectRefused({ reason: "made_up" })),
      );
      expect(Exit.hasDies(unknownReason)).toBe(true);
    }),
  );
});

describe("scannerTransportLayer", () => {
  it.effect("passes the request fields as options and renames final_url", () =>
    Effect.gen(function* () {
      const seen: Array<unknown> = [];
      const pinned = Layer.succeed(PinnedTransport, {
        request: (url, method, options) => {
          seen.push({ url, method, options });
          const validator = options?.redirectValidator;
          return Effect.succeed({
            status: 200,
            headers: { "x-validator": String(validator?.("https://other.test/")) },
            body: new Uint8Array([104, 105]),
            finalUrl: "https://example.test/final",
          });
        },
        validateUrl: () => Effect.void,
        resolvePublicDestination: () => Effect.die("unused"),
        tcpReachable: (_url, options) => Effect.succeed(options?.connectTimeoutMillis === 3_000),
      });
      const transport = yield* Effect.service(ScannerTransport).pipe(
        Effect.provide(scannerTransportLayer({ trustedAddresses: [] }).pipe(Layer.provide(pinned))),
      );
      const response = yield* transport.exchange({
        url: "https://example.test/",
        method: "GET",
        headers: [["user-agent", "test"]],
        body: undefined,
        sameOrigin: "https://example.test/",
        redirectValidator: () => new RequestRefused({ reason: "cross_site_redirect" }),
        connectTimeoutMillis: 5_000,
        receiveTimeoutMillis: 10_000,
        totalTimeoutMillis: 20_000,
        maxBodySize: 2_000_000,
        maxRedirects: 5,
        maxRetries: 1,
        allowHttpsDowngrade: false,
      });
      expect(response.final_url).toBe("https://example.test/final");
      expect(response.headers["x-validator"]).toBe("cross_site_redirect");
      expect(seen[0]).toMatchObject({
        url: "https://example.test/",
        method: "GET",
        options: {
          headers: [["user-agent", "test"]],
          sameOrigin: "https://example.test/",
          totalTimeoutMillis: 20_000,
          maxRetries: 1,
          trustedAddresses: [],
        },
      });
      expect(seen[0]).not.toHaveProperty("options.body");
      expect(yield* transport.tcpReachable("https://example.test/", 3_000)).toBe(true);
    }),
  );
});
