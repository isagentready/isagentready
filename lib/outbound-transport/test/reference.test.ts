/**
 * Compares the port with the answers of the Elixir code. `reference/generate.exs`
 * wrote the fixtures in the Elixir container (OTP 28, Mint 1.11.0). Each
 * test collects every difference, so a failure lists all inputs that differ.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { globallyRoutable } from "../src/AddressPolicy.ts";
import { bytesText, isValidUtf8, latin1Bytes } from "../src/Bytes.ts";
import { elixirTerm } from "../src/Errors.ts";
import type { ClientReason, ResponseEvent } from "../src/HttpClient.ts";
import {
  format,
  fromParts,
  parseAddress,
  parseIpv4Strict,
  parseIpv6Strict,
} from "../src/IpAddress.ts";
import { makeHttp1Decoder } from "../src/node/Http1Decoder.ts";
import { OutboundTransport } from "../src/OutboundTransport.ts";
import { formatUri, mergeUri, parseUri, type Uri } from "../src/Uri.ts";
import {
  constantResolver,
  header,
  respond,
  scriptedClient,
  transportLayer,
} from "./support/fakes.ts";
import { fromBase64, loadFixture, toBase64 } from "./support/fixtures.ts";

/** The entries where `actual` and `expected` differ. */
const differences = <A, B>(
  entries: ReadonlyArray<A>,
  compare: (entry: A) => { readonly expected: B; readonly actual: B },
): ReadonlyArray<{ readonly entry: A; readonly expected: B; readonly actual: B }> =>
  Arr.flatMap(entries, (entry) => {
    const { expected, actual } = compare(entry);
    return Equal.equals(expected, actual) ? [] : [{ entry, expected, actual }];
  });

const Nullable = Schema.NullOr(Schema.String);

const addresses = await loadFixture(
  "reference/addresses.json",
  Schema.Array(Schema.Struct({ t: Schema.Array(Schema.Int), s: Schema.String, g: Schema.Boolean })),
);

describe("address policy", () => {
  it("has several thousand reference addresses", () => {
    expect(addresses.length).toBeGreaterThan(5_000);
  });

  it("classifies every reference address as globally_routable?/1 does", () => {
    const found = differences(addresses, (entry) => {
      const value = fromParts(entry.t);
      return { expected: entry.g, actual: value === undefined ? null : globallyRoutable(value) };
    });
    expect(found).toEqual([]);
  });

  it("formats every reference address as inet:ntoa/1 does", () => {
    const found = differences(addresses, (entry) => {
      const value = fromParts(entry.t);
      return { expected: entry.s, actual: value === undefined ? null : format(value) };
    });
    expect(found).toEqual([]);
  });
});

const Parts = Schema.NullOr(Schema.Array(Schema.Int));
const ipTexts = await loadFixture(
  "reference/ip-parse.json",
  Schema.Array(
    Schema.Struct({ s: Schema.String, address: Parts, ipv4strict: Parts, ipv6strict: Parts }),
  ),
);

describe("IP address text", () => {
  it("parses every reference text as the :inet parsers do", () => {
    expect(ipTexts.length).toBeGreaterThan(2_000);
    const found = differences(ipTexts, (entry) => ({
      expected: [entry.address, entry.ipv4strict, entry.ipv6strict],
      actual: [
        parseAddress(entry.s)?.parts ?? null,
        parseIpv4Strict(entry.s)?.parts ?? null,
        parseIpv6Strict(entry.s)?.parts ?? null,
      ],
    }));
    expect(found).toEqual([]);
  });
});

const uriFixture = await loadFixture(
  "reference/uri.json",
  Schema.Struct({
    parse: Schema.Array(
      Schema.Struct({
        s: Schema.String,
        ok: Schema.Boolean,
        scheme: Schema.optional(Nullable),
        userinfo: Schema.optional(Nullable),
        host: Schema.optional(Nullable),
        port: Schema.optional(Schema.NullOr(Schema.Int)),
        path: Schema.optional(Nullable),
        query: Schema.optional(Nullable),
        fragment: Schema.optional(Nullable),
        string: Schema.optional(Nullable),
        validate: Schema.Struct({
          ok: Schema.Boolean,
          host: Schema.optional(Schema.String),
          port: Schema.optional(Schema.Int),
          address: Schema.optional(Schema.String),
          error: Schema.optional(Schema.String),
        }),
      }),
    ),
    merge: Schema.Array(
      Schema.Struct({
        base: Schema.String,
        location: Schema.String,
        result: Schema.Struct({
          ok: Schema.Boolean,
          url: Schema.optional(Schema.String),
          error: Schema.optional(Schema.String),
        }),
      }),
    ),
  }),
);

type ParseEntry = (typeof uriFixture.parse)[number];

/** The parts of a URI that the reference run gave, with `null` for a missing part. */
const expectedParts = (entry: ParseEntry): ReadonlyArray<string | number | null> => [
  entry.scheme ?? null,
  entry.userinfo ?? null,
  entry.host ?? null,
  entry.port ?? null,
  entry.path ?? null,
  entry.query ?? null,
  entry.fragment ?? null,
  entry.string ?? null,
];

/** The same parts of a parsed URI, and its formatted text. */
const actualParts = (uri: Uri): ReadonlyArray<string | number | null> => [
  uri.scheme,
  uri.userinfo,
  uri.host,
  uri.port,
  uri.path,
  uri.query,
  uri.fragment,
  formatUri(uri) ?? null,
];

describe("URI", () => {
  it("parses and formats every reference URL as URI.new/1 and URI.to_string/1 do", () => {
    expect(uriFixture.parse.length).toBeGreaterThan(1_000);
    const found = differences(uriFixture.parse, (entry) => {
      const uri = parseUri(entry.s);
      return {
        expected: entry.ok ? expectedParts(entry) : null,
        actual: uri === undefined ? null : actualParts(uri),
      };
    });
    expect(found).toEqual([]);
  });

  it.effect("validates every reference URL as resolve_public_destination/2 does", () =>
    Effect.gen(function* () {
      const transport = yield* OutboundTransport;
      const results = yield* Effect.forEach(uriFixture.parse, (entry) =>
        transport.resolvePublicDestination(entry.s).pipe(
          Effect.map((destination) => ({
            ok: true,
            host: destination.host,
            port: destination.port,
            address: format(destination.address),
          })),
          Effect.catch((error) => Effect.succeed({ ok: false, error: elixirTerm(error) })),
          Effect.map((actual) => ({ entry: entry.s, expected: entry.validate, actual })),
        ),
      );
      expect(
        Arr.filter(results, (result) => !Equal.equals(result.expected, result.actual)),
      ).toEqual([]);
    }).pipe(
      Effect.provide(
        // The Elixir run used a resolver that answers every host with this address.
        transportLayer(scriptedClient(() => respond(200)).layer, constantResolver("93.184.216.34")),
      ),
    ),
  );

  it("merges every reference redirect as redirect_url/2 does", () => {
    expect(uriFixture.merge.length).toBeGreaterThan(100);
    const found = differences(uriFixture.merge, (entry) => {
      const location = fromBase64(entry.location);
      const target = isValidUtf8(location) ? parseUri(bytesText(location)) : undefined;
      const base = parseUri(entry.base);
      const merged =
        target === undefined || base === undefined ? undefined : mergeUri(base, target);
      const url = merged === undefined ? undefined : formatUri(merged);
      return {
        expected: entry.result,
        actual: url === undefined ? { ok: false, error: "invalid_redirect" } : { ok: true, url },
      };
    });
    expect(found).toEqual([]);
  });
});

const gzipCases = await loadFixture(
  "reference/gzip.json",
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      body: Schema.String,
      max: Schema.Int,
      result: Schema.Struct({
        ok: Schema.Boolean,
        body: Schema.optional(Schema.String),
        error: Schema.optional(Schema.String),
      }),
    }),
  ),
);

describe("gzip decoding", () => {
  for (const entry of gzipCases) {
    it.effect(`decodes "${entry.name}" as inflate_gzip/2 does`, () =>
      Effect.gen(function* () {
        const transport = yield* OutboundTransport;
        const result = yield* transport
          .request("https://gzip.test/", "GET", { maxBodySize: entry.max })
          .pipe(
            Effect.map((response) => ({ ok: true, body: toBase64(response.body) })),
            Effect.catch((error) => Effect.succeed({ ok: false, error: elixirTerm(error) })),
          );
        expect(result).toEqual(entry.result);
      }).pipe(
        Effect.provide(
          transportLayer(
            scriptedClient(() =>
              respond(200, [header("content-encoding", "gzip")], fromBase64(entry.body)),
            ).layer,
            constantResolver("93.184.216.34"),
          ),
        ),
      ),
    );
  }
});

const Term = Schema.Struct({ module: Schema.String, reason: Schema.String });
const http1Cases = await loadFixture(
  "reference/http1.json",
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      method: Schema.String,
      chunks: Schema.Array(Schema.String),
      close: Schema.Boolean,
      recvs: Schema.Array(
        Schema.Struct({
          ok: Schema.Boolean,
          error: Schema.optional(Term),
          events: Schema.Array(
            Schema.Struct({
              type: Schema.String,
              status: Schema.optional(Schema.Int),
              headers: Schema.optional(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
              data: Schema.optional(Schema.String),
              error: Schema.optional(Term),
            }),
          ),
        }),
      ),
    }),
  ),
);

const reasonTerm = (reason: ClientReason): Record<string, string> => {
  switch (reason._tag) {
    case "Protocol":
      return { module: "Mint.HTTPError", reason: reason.name };
    case "Posix":
      return { module: "Mint.TransportError", reason: reason.name };
    case "Tls":
    case "Other":
      return { module: "Mint.TransportError", reason: reason.detail };
  }
};

/** The event in the encoding of `generate.exs`. */
const encodeEvent = (event: ResponseEvent): Record<string, unknown> => {
  switch (event.type) {
    case "status":
      return { type: "status", status: event.status };
    case "headers":
      return {
        type: "headers",
        headers: Arr.map(event.headers, ([name, value]) => [
          toBase64(latin1Bytes(name)),
          toBase64(value),
        ]),
      };
    case "data":
      return { type: "data", data: toBase64(event.data) };
    case "done":
      return { type: "done" };
    case "error":
      return { type: "error", error: reasonTerm(event.reason) };
    case "other":
      return { type: "other" };
  }
};

describe("Mint HTTP/1 response decoder", () => {
  for (const entry of http1Cases) {
    it(`decodes "${entry.name}" as Mint.HTTP1 does`, () => {
      const decoder = makeHttp1Decoder(entry.method);
      const chunks = [...entry.chunks];
      const recvs: Array<Record<string, unknown>> = [];
      while (recvs.length < entry.recvs.length) {
        const chunk = chunks.shift();
        // A read after Mint closed the connection, or after the peer closed it, ends with `closed`.
        const result =
          chunk === undefined || decoder.closed()
            ? decoder.handleClose()
            : decoder.handleData(fromBase64(chunk));
        const encoded = Arr.map(result.events, encodeEvent);
        recvs.push(
          result.error === undefined
            ? { ok: true, events: encoded }
            : { ok: false, error: reasonTerm(result.error), events: encoded },
        );
        if (result.error !== undefined) break;
      }
      expect(recvs).toEqual(entry.recvs);
    });
  }
});

const meta = await loadFixture(
  "reference/meta.json",
  Schema.Struct({ otp: Schema.String, elixir: Schema.String, mint: Schema.String }),
);

describe("fixture metadata", () => {
  it("names the production runtime", () => {
    expect(meta).toEqual({ otp: "28", elixir: "1.20.0", mint: "1.11.0" });
  });
});
