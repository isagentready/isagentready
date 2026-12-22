/**
 * The tests of `outbound_transport_test.exs`, `http_client_seam_test.exs` and
 * the transport cases of `fetcher_test.exs`, on the scripted seams. The
 * Elixir tests that inject `request_fun` use the scripted client here: the
 * port has no `request_fun`, and the client seam carries the same requests.
 */
import * as Str from "effect/String";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { gzipSync } from "node:zlib";
import { bytesText } from "../src/Bytes.ts";
import { elixirTerm } from "../src/Errors.ts";
import {
  OtherReason,
  PosixReason,
  ProtocolReason,
  type RequestSpec,
  TlsReason,
} from "../src/HttpClient.ts";
import { format } from "../src/IpAddress.ts";
import {
  localOutboundTransportLayer,
  type Method,
  OutboundTransport,
  type TransportOptions,
  type TransportResponse,
} from "../src/OutboundTransport.ts";
import { type AddressFamily, ResolverError } from "../src/Resolver.ts";
import { TcpProbe, TcpProbeError } from "../src/TcpProbe.ts";
import {
  address,
  events,
  failRead,
  functionResolver,
  header,
  openError,
  reads,
  type Reply,
  respond,
  scriptedClient,
  tableResolver,
  transportLayer,
} from "./support/fakes.ts";

const publicIpv4 = "93.184.216.34";
const privateIpv4 = "10.0.0.1";
const publicIpv6 = "2606:2800:220:1:248:1893:25c8:1946";
const privateIpv6 = "fd00::1";
const encode = (value: string): Uint8Array => new TextEncoder().encode(value);

type Script = (spec: RequestSpec, index: number) => Reply;
type Table = Readonly<Record<string, ReadonlyArray<string>>>;

/** The request URL of a spec, as the recording format defines it. */
const specUrl = (spec: RequestSpec): string => {
  const host = Option.getOrElse(
    Option.map(
      Arr.findFirst(spec.headers, ([name]) => name === "host"),
      ([, value]) => value,
    ),
    () => "",
  );
  return `${spec.scheme}://${host}${spec.path}`;
};

interface Run {
  readonly result: TransportResponse | string;
  readonly specs: ReadonlyArray<RequestSpec>;
  readonly closed: ReadonlyArray<number>;
  readonly queries: ReadonlyArray<readonly [string, AddressFamily]>;
}

/** Runs one request on scripted seams. A failure becomes its Elixir term. */
const run = (
  url: string,
  method: Method,
  options: TransportOptions,
  script: Script,
  table: Table = {},
): Effect.Effect<Run> => {
  const client = scriptedClient(script);
  const resolver = tableResolver(table);
  return Effect.gen(function* () {
    const transport = yield* OutboundTransport;
    const result = yield* transport
      .request(url, method, options)
      .pipe(Effect.catch((error) => Effect.succeed(elixirTerm(error))));
    return {
      result,
      specs: client.log.specs,
      closed: client.log.closed,
      queries: resolver.log.queries,
    };
  }).pipe(Effect.provide(transportLayer(client.layer, resolver.layer)));
};

/** The Elixir term of `validate_url/2` with a table resolver. */
const validate = (
  url: string,
  table: Table = {},
): Effect.Effect<{
  readonly result: string;
  readonly queries: ReadonlyArray<readonly [string, AddressFamily]>;
}> => {
  const resolver = tableResolver(table);
  return Effect.gen(function* () {
    const transport = yield* OutboundTransport;
    const result = yield* transport.validateUrl(url).pipe(
      Effect.as(":ok"),
      Effect.catch((error) => Effect.succeed(elixirTerm(error))),
    );
    return { result, queries: resolver.log.queries };
  }).pipe(Effect.provide(transportLayer(scriptedClient(() => respond(200)).layer, resolver.layer)));
};

const validateWith = (
  url: string,
  resolve: Parameters<typeof functionResolver>[0],
): Effect.Effect<string> =>
  Effect.gen(function* () {
    const transport = yield* OutboundTransport;
    return yield* transport.validateUrl(url).pipe(
      Effect.as(":ok"),
      Effect.catch((error) => Effect.succeed(elixirTerm(error))),
    );
  }).pipe(
    Effect.provide(
      transportLayer(scriptedClient(() => respond(200)).layer, functionResolver(resolve)),
    ),
  );

const body = (response: TransportResponse | string): string =>
  typeof response === "string" ? response : bytesText(response.body);

const statusAndBody = (response: TransportResponse | string): unknown =>
  typeof response === "string" ? response : [response.status, bytesText(response.body)];

const servfail = Effect.fail(new ResolverError({ reason: "servfail" }));

describe("resolvePublicDestination", () => {
  it.effect("returns one exact address only after validating the complete address set", () =>
    Effect.gen(function* () {
      const resolver = tableResolver({ "public.test": [publicIpv4, publicIpv6] });
      const destination = yield* Effect.gen(function* () {
        const transport = yield* OutboundTransport;
        return yield* transport.resolvePublicDestination("https://public.test/path?private=value");
      }).pipe(
        Effect.provide(transportLayer(scriptedClient(() => respond(200)).layer, resolver.layer)),
      );
      expect({ ...destination, address: format(destination.address) }).toEqual({
        host: "public.test",
        port: 443,
        address: publicIpv4,
      });
      expect(resolver.log.queries).toEqual([
        ["public.test", "inet"],
        ["public.test", "inet6"],
      ]);
    }),
  );

  it.effect("fails closed for mixed public and private answers", () =>
    Effect.map(
      validate("https://mixed-proxy.test", { "mixed-proxy.test": [publicIpv4, privateIpv4] }),
      ({ result }) => expect(result).toBe(":private_ip"),
    ),
  );
});

describe("validateUrl", () => {
  it.effect("rejects empty DNS labels before the resolver runs", () =>
    Effect.map(
      validate("https://lukasztomaszewski...pl", { "lukasztomaszewski...pl": [publicIpv4] }),
      (outcome) => expect(outcome).toEqual({ result: ":invalid_url", queries: [] }),
    ),
  );

  it.effect("rejects mixed answers in A, in AAAA and across families", () =>
    Effect.gen(function* () {
      expect(
        (yield* validate("https://mixed-a.test", { "mixed-a.test": [publicIpv4, privateIpv4] }))
          .result,
      ).toBe(":private_ip");
      expect(
        (yield* validate("https://mixed-aaaa.test", {
          "mixed-aaaa.test": [publicIpv6, privateIpv6],
        })).result,
      ).toBe(":private_ip");
      expect(
        (yield* validate("https://dual-stack.test", {
          "dual-stack.test": [publicIpv4, privateIpv6],
        })).result,
      ).toBe(":private_ip");
    }),
  );

  it.effect("rejects credentials and invalid ports", () =>
    Effect.gen(function* () {
      expect((yield* validate("https://user:secret@example.com")).result).toBe(
        ":url_has_credentials",
      );
      expect((yield* validate("https://user@example.com")).result).toBe(":url_has_credentials");
      expect((yield* validate("https://example.com:0")).result).toBe(":invalid_port");
      expect((yield* validate("https://example.com:65536")).result).toBe(":invalid_port");
      expect((yield* validate("https://example.com:not-a-port")).result).toBe(":invalid_port");
    }),
  );

  it.effect("rejects private, loopback, link-local, reserved and documentation destinations", () =>
    Effect.gen(function* () {
      const blocked = [
        "127.0.0.1",
        "127.0.0.2",
        "127.1",
        "0x7f.1",
        "2130706433",
        "10.0.0.1",
        "172.16.0.1",
        "172.31.255.255",
        "192.168.1.1",
        "169.254.1.1",
        "0.0.0.0",
        "100.64.0.1",
        "192.0.2.1",
        "198.18.0.1",
        "203.0.113.1",
        "[::1]",
        "[::]",
        "[::2]",
        "[fc00::1]",
        "[fd00::1]",
        "[fe80::1]",
        "[::ffff:127.0.0.1]",
        "[::ffff:10.0.0.1]",
        "[64:ff9b::1]",
        "[64:ff9b::7f00:1]",
        "[2001:db8::1]",
        "[2002::1]",
        "[3fff::1]",
        "[2d00::1]",
        "[4000::1]",
        "[::ffff:0:127.0.0.1]",
        "localhost",
        "localhost.",
      ];
      const results = yield* Effect.forEach(blocked, (host) =>
        Effect.map(validate(`https://${host}`), ({ result }) => [host, result]),
      );
      expect(Arr.filter(results, ([, result]) => result !== ":private_ip")).toEqual([]);
    }),
  );

  it.effect("resolves localhost in the local transport only, under the same address policy", () =>
    Effect.gen(function* () {
      const loopback = address("127.0.0.1");
      const resolver = tableResolver({ localhost: ["127.0.0.1"], "localhost.": ["127.0.0.1"] });
      const seams = [scriptedClient(() => respond(200)).layer, resolver.layer] as const;
      const resultOf = (url: string, options: TransportOptions) =>
        Effect.gen(function* () {
          const transport = yield* OutboundTransport;
          return yield* transport.validateUrl(url, options).pipe(
            Effect.as(":ok"),
            Effect.catch((error) => Effect.succeed(elixirTerm(error))),
          );
        });
      const trusted = { trustedAddresses: [loopback] };
      const local = transportLayer(...seams, undefined, localOutboundTransportLayer);
      const hosted = transportLayer(...seams);
      for (const url of ["http://localhost:3000/", "http://localhost.:3000/"]) {
        expect(yield* resultOf(url, trusted).pipe(Effect.provide(local))).toBe(":ok");
        expect(yield* resultOf(url, {}).pipe(Effect.provide(local))).toBe(":private_ip");
        expect(yield* resultOf(url, trusted).pipe(Effect.provide(hosted))).toBe(":private_ip");
      }
      expect(yield* resultOf("http://10.0.0.1/", trusted).pipe(Effect.provide(local))).toBe(
        ":private_ip",
      );
    }),
  );

  it.effect(
    "accepts public literals, assigned global IPv6 and the NAT64 form of a public address",
    () =>
      Effect.gen(function* () {
        const allowed = [
          "172.32.0.1",
          "8.8.8.8",
          `[${publicIpv6}]`,
          "[2620:4f:8000::1]",
          "[2607:f8b0:4004:800::200e]",
          "[64:ff9b::5db8:d822]",
        ];
        const results = yield* Effect.forEach(allowed, (host) =>
          Effect.map(validate(`https://${host}`), ({ result }) => [host, result]),
        );
        expect(Arr.filter(results, ([, result]) => result !== ":ok")).toEqual([]);
      }),
  );

  it.effect(
    "rejects other schemes and a missing host, and accepts host names with public answers",
    () =>
      Effect.gen(function* () {
        expect((yield* validate("ftp://example.com")).result).toBe(":invalid_scheme");
        expect((yield* validate("file:///etc/passwd")).result).toBe(":invalid_scheme");
        expect((yield* validate("example.com")).result).toBe(":invalid_scheme");
        expect((yield* validate("https://")).result).toBe(":missing_host");
        expect(
          (yield* validate("https://www.example.com/path?q=1", { "www.example.com": [publicIpv4] }))
            .result,
        ).toBe(":ok");
        expect(
          (yield* validate("http://example.com", { "example.com": [publicIpv4] })).result,
        ).toBe(":ok");
        expect(
          (yield* validate("http://example.com.", { "example.com.": [publicIpv4] })).result,
        ).toBe(":ok");
      }),
  );

  it.effect("accepts per-family NODATA and queries both families", () =>
    Effect.gen(function* () {
      const families: Array<AddressFamily> = [];
      const result = yield* validateWith("https://a-only.test", (_host, family) => {
        families.push(family);
        return Effect.succeed(family === "inet" ? [address(publicIpv4)] : []);
      });
      expect(result).toBe(":ok");
      expect(families).toEqual(["inet", "inet6"]);
    }),
  );

  it.effect("accepts the answers of one family when the other family fails", () =>
    Effect.gen(function* () {
      const pin = (failing: AddressFamily, answer: string): Effect.Effect<string> =>
        Effect.gen(function* () {
          const transport = yield* OutboundTransport;
          return yield* transport.resolvePublicDestination("https://partial-dns.test");
        }).pipe(
          Effect.provide(
            transportLayer(
              scriptedClient(() => respond(200)).layer,
              functionResolver((_host, family) =>
                family === failing ? servfail : Effect.succeed([address(answer)]),
              ),
            ),
          ),
          Effect.map((destination) => format(destination.address)),
          Effect.orDie,
        );
      expect(yield* pin("inet6", publicIpv4)).toBe(publicIpv4);
      expect(yield* pin("inet", publicIpv6)).toBe(publicIpv6);
    }),
  );

  it.effect("removes duplicate answers and pins the first A answer", () =>
    Effect.gen(function* () {
      const destination = yield* Effect.gen(function* () {
        const transport = yield* OutboundTransport;
        return yield* transport.resolvePublicDestination("https://dup.test");
      }).pipe(
        Effect.provide(
          transportLayer(
            scriptedClient(() => respond(200)).layer,
            functionResolver((_host, family) =>
              Effect.succeed(
                family === "inet"
                  ? [address("8.8.8.8"), address("8.8.4.4"), address("8.8.8.8")]
                  : [address(publicIpv6)],
              ),
            ),
          ),
        ),
        Effect.orDie,
      );
      expect(format(destination.address)).toBe("8.8.8.8");
    }),
  );

  it.effect("still rejects a private answer when the other family fails", () =>
    Effect.map(
      validateWith("https://partial-dns.test", (_host, family) =>
        family === "inet" ? Effect.succeed([address(privateIpv4)]) : servfail,
      ),
      (result) => expect(result).toBe(":private_ip"),
    ),
  );

  it.effect("fails when no family returns an address", () =>
    Effect.gen(function* () {
      expect(yield* validateWith("https://broken-dns.test", () => servfail)).toBe(
        ":dns_resolution_failed",
      );
      expect(
        yield* validateWith("https://broken-dns.test", (_host, family) =>
          family === "inet" ? Effect.succeed([]) : servfail,
        ),
      ).toBe(":dns_resolution_failed");
      expect(yield* validateWith("https://broken-dns.test", () => Effect.succeed([]))).toBe(
        ":dns_resolution_failed",
      );
    }),
  );

  it.effect("trusts only the listed addresses", () =>
    Effect.gen(function* () {
      const check = (trusted: ReadonlyArray<string>): Effect.Effect<string> =>
        Effect.gen(function* () {
          const transport = yield* OutboundTransport;
          return yield* transport
            .validateUrl("http://fixture.test", { trustedAddresses: Arr.map(trusted, address) })
            .pipe(
              Effect.as(":ok"),
              Effect.catch((error) => Effect.succeed(elixirTerm(error))),
            );
        }).pipe(
          Effect.provide(
            transportLayer(
              scriptedClient(() => respond(200)).layer,
              tableResolver({ "fixture.test": ["127.0.0.1"] }).layer,
            ),
          ),
        );
      expect(yield* check(["127.0.0.1"])).toBe(":ok");
      expect(yield* check(["127.0.0.2"])).toBe(":private_ip");
      expect(yield* check([])).toBe(":private_ip");
    }),
  );
});

describe("request redirects", () => {
  const table: Table = { "public.test": [publicIpv4] };

  it.effect("preserves OPTIONS through every redirect status", () =>
    Effect.gen(function* () {
      for (const status of [301, 302, 303, 307, 308]) {
        const outcome = yield* run(
          "https://public.test/start",
          "OPTIONS",
          { sameOrigin: "https://public.test/start" },
          (spec) =>
            spec.path === "/start" ? respond(status, [header("location", "/final")]) : respond(204),
          table,
        );
        expect(
          typeof outcome.result === "string"
            ? outcome.result
            : [outcome.result.status, outcome.result.finalUrl],
        ).toEqual([204, "https://public.test/final"]);
        expect(Arr.map(outcome.specs, (spec) => spec.method)).toEqual(["OPTIONS", "OPTIONS"]);
      }
    }),
  );

  it.effect("changes GET only for 303 and keeps HEAD", () =>
    Effect.gen(function* () {
      const methods = (method: Method, status: number): Effect.Effect<ReadonlyArray<string>> =>
        Effect.map(
          run(
            "https://public.test/start",
            method,
            {},
            (spec) =>
              spec.path === "/start"
                ? respond(status, [header("location", "/final")])
                : respond(200),
            table,
          ),
          (outcome) => Arr.map(outcome.specs, (spec) => spec.method),
        );
      expect(yield* methods("HEAD", 303)).toEqual(["HEAD", "HEAD"]);
      expect(yield* methods("GET", 303)).toEqual(["GET", "GET"]);
      expect(yield* methods("GET", 307)).toEqual(["GET", "GET"]);
    }),
  );

  it.effect(
    "a same-origin request rejects a cross-origin redirect before it resolves or connects",
    () =>
      Effect.map(
        run(
          "https://public.test/start",
          "GET",
          { sameOrigin: "https://public.test" },
          (spec) =>
            spec.path === "/start"
              ? respond(302, [header("location", "https://other.test/next")])
              : respond(200, [], "unexpected"),
          { "public.test": [publicIpv4], "other.test": [publicIpv4] },
        ),
        (outcome) => {
          expect(outcome.result).toBe(":cross_origin_redirect");
          expect(outcome.specs.length).toBe(1);
          expect(Arr.filter(outcome.queries, ([host]) => host === "other.test")).toEqual([]);
        },
      ),
  );

  it.effect("compares an origin by scheme, lower case host and port", () =>
    Effect.gen(function* () {
      const follow = (sameOrigin: string, location: string): Effect.Effect<unknown> =>
        Effect.map(
          run(
            "https://public.test/start",
            "GET",
            { sameOrigin },
            (spec) =>
              spec.path === "/start"
                ? respond(302, [header("location", location)])
                : respond(200, [], "ok"),
            {
              "public.test": [publicIpv4],
              "PUBLIC.test": [publicIpv4],
            },
          ),
          (outcome) => body(outcome.result),
        );
      expect(yield* follow("https://PUBLIC.test:443/other", "/next")).toBe("ok");
      expect(yield* follow("https://public.test", "https://PUBLIC.test/next")).toBe("ok");
      expect(yield* follow("https://public.test:8443", "/next")).toBe(":cross_origin_redirect");
      expect(yield* follow("http://public.test", "/next")).toBe(":cross_origin_redirect");
      // A reference with a scheme and no host has the origin {https, nil, 443}.
      expect(yield* follow("https://public.test", "https:relative")).toBe(":cross_origin_redirect");
      // Only the scheme differs: the same host and the same port.
      expect(yield* follow("http://public.test:443", "/next")).toBe(":cross_origin_redirect");
      expect(yield* follow("https://other.test", "/next")).toBe(":cross_origin_redirect");
      expect(yield* follow("not a url", "/next")).toBe(":cross_origin_redirect");
      // A protocol-relative target has no port after the merge: the origin
      // takes the default port of the scheme, as `uri.port || default_port(scheme)`.
      expect(yield* follow("https://public.test", "//public.test/next")).toBe("ok");
      expect(yield* follow("https://public.test", "//other.test/")).toBe(":cross_origin_redirect");
    }),
  );

  it.effect("rejects a redirect to an HTTP private literal as a downgrade before it connects", () =>
    Effect.map(
      run(
        "https://public.test/start",
        "GET",
        {},
        () => respond(302, [header("location", "http://127.0.0.1/admin")]),
        table,
      ),
      (outcome) => {
        expect(outcome.result).toBe(":redirect_downgrade");
        expect(outcome.specs.length).toBe(1);
      },
    ),
  );

  it.effect("rejects a redirect to a private HTTPS literal and to a mixed-DNS host name", () =>
    Effect.gen(function* () {
      const literal = yield* run(
        "https://public.test/start",
        "GET",
        {},
        () => respond(302, [header("location", "https://127.0.0.1/admin")]),
        table,
      );
      expect(literal.result).toBe(":private_ip");
      const mixed = yield* run(
        "https://public.test/start",
        "GET",
        {},
        () => respond(302, [header("location", "https://mixed.test/next")]),
        {
          "public.test": [publicIpv4],
          "mixed.test": [publicIpv4, privateIpv4],
        },
      );
      expect(mixed.result).toBe(":private_ip");
      expect(mixed.specs.length).toBe(1);
    }),
  );

  it.effect("detects redirect loops and a redirect to the same URL", () =>
    Effect.gen(function* () {
      const loop = yield* run(
        "https://loop.test/a",
        "GET",
        { maxRedirects: 5 },
        (spec) => respond(302, [header("location", spec.path === "/a" ? "/b" : "/a")]),
        {
          "loop.test": [publicIpv4],
        },
      );
      expect(loop.result).toBe(":redirect_loop");
      expect(Arr.map(loop.specs, specUrl)).toEqual(["https://loop.test/a", "https://loop.test/b"]);
      const self = yield* run(
        "https://loop.test/a",
        "GET",
        {},
        () => respond(301, [header("location", "https://loop.test/a")]),
        { "loop.test": [publicIpv4] },
      );
      expect(self.result).toBe(":redirect_loop");
    }),
  );

  it.effect("enforces the redirect hop limit", () =>
    Effect.gen(function* () {
      const next = (spec: RequestSpec): Reply =>
        respond(302, [header("location", `/${Number(Str.slice(spec.path, 1)) + 1}`)]);
      const limited = yield* run("https://redirect.test/0", "GET", { maxRedirects: 2 }, next, {
        "redirect.test": [publicIpv4],
      });
      expect(limited.result).toBe(":too_many_redirects");
      expect(Arr.map(limited.specs, (spec) => spec.path)).toEqual(["/0", "/1", "/2"]);
      const allowed = yield* run(
        "https://redirect.test/0",
        "GET",
        { maxRedirects: 2 },
        (spec) => (spec.path === "/2" ? respond(200, [], "two") : next(spec)),
        {
          "redirect.test": [publicIpv4],
        },
      );
      expect(body(allowed.result)).toBe("two");
      const defaults = yield* run("https://redirect.test/0", "GET", {}, next, {
        "redirect.test": [publicIpv4],
      });
      expect(defaults.specs.length).toBe(6);
    }),
  );

  it.effect("refuses every redirect with a negative hop limit, as `count < max` does", () =>
    Effect.map(
      run(
        "https://public.test/start",
        "GET",
        { maxRedirects: -1 },
        (spec) =>
          spec.path === "/start"
            ? respond(302, [header("location", "/next")])
            : respond(200, [], "ok"),
        table,
      ),
      (outcome) =>
        expect([outcome.result, outcome.specs.length]).toEqual([":too_many_redirects", 1]),
    ),
  );

  it.effect("checks the hop limit before the Location value", () =>
    Effect.map(
      run(
        "https://public.test/start",
        "GET",
        { maxRedirects: 0 },
        () => respond(302, [header("location", new Uint8Array([0xff]))]),
        table,
      ),
      (outcome) => expect(outcome.result).toBe(":too_many_redirects"),
    ),
  );

  it.effect("rejects HTTPS to HTTP downgrade by default and allows it on request", () =>
    Effect.gen(function* () {
      const script: Script = (spec) =>
        spec.scheme === "https"
          ? respond(302, [header("location", "http://public.test/next")])
          : respond(200, [], "plain");
      const refused = yield* run("https://public.test/start", "GET", {}, script, table);
      expect(refused.result).toBe(":redirect_downgrade");
      const allowed = yield* run(
        "https://public.test/start",
        "GET",
        { allowHttpsDowngrade: true },
        script,
        table,
      );
      expect(
        typeof allowed.result === "string"
          ? allowed.result
          : [bytesText(allowed.result.body), allowed.result.finalUrl],
      ).toEqual(["plain", "http://public.test/next"]);
      const upgrade = yield* run(
        "http://public.test/start",
        "GET",
        {},
        (spec) =>
          spec.scheme === "http"
            ? respond(301, [header("location", "https://public.test/")])
            : respond(200, [], "secure"),
        table,
      );
      expect(body(upgrade.result)).toBe("secure");
    }),
  );

  it.effect(
    "passes every digit of a long redirect port to the validator, as URI.to_string/1 does",
    () =>
      Effect.gen(function* () {
        const seen: Array<string> = [];
        const outcome = yield* run(
          "https://public.test/start",
          "GET",
          { redirectValidator: (url) => (seen.push(url), undefined) },
          () => respond(302, [header("location", "https://h.test:000099999999999999999999999/")]),
          table,
        );
        expect([outcome.result, seen]).toEqual([
          ":invalid_port",
          ["https://h.test:99999999999999999999999/"],
        ]);
      }),
  );

  it.effect(
    "returns invalid_redirect for a Location value with invalid UTF-8 or invalid syntax",
    () =>
      Effect.gen(function* () {
        for (const location of [new Uint8Array([0xff]), encode("/a b"), encode("http://[::1/")]) {
          const outcome = yield* run(
            "https://public.test/start",
            "GET",
            {},
            () => respond(302, [header("location", location)]),
            table,
          );
          expect(outcome.result).toBe(":invalid_redirect");
        }
      }),
  );

  it.effect("returns a redirect status without Location as the response", () =>
    Effect.map(
      run("https://public.test/start", "GET", {}, () => respond(301, [], "moved"), table),
      (outcome) => expect(statusAndBody(outcome.result)).toEqual([301, "moved"]),
    ),
  );

  it.effect("returns other statuses with Location as the response", () =>
    Effect.gen(function* () {
      for (const status of [200, 300, 304, 305, 306, 309]) {
        const outcome = yield* run(
          "https://public.test/start",
          "GET",
          {},
          () => respond(status, [header("location", "/next")]),
          table,
        );
        expect(outcome.specs.length).toBe(1);
      }
    }),
  );

  it.effect("runs the redirect validator before it resolves the next host", () =>
    Effect.gen(function* () {
      const refused = yield* run(
        "https://public.test/start",
        "GET",
        {
          redirectValidator: (url) =>
            Str.includes(url, "other.test") ? "cross_site_redirect" : undefined,
        },
        () => respond(302, [header("location", "https://other.test/")]),
        { "public.test": [publicIpv4], "other.test": [publicIpv4] },
      );
      expect(refused.result).toBe("cross_site_redirect");
      expect(Arr.filter(refused.queries, ([host]) => host === "other.test")).toEqual([]);
      const seen: Array<string> = [];
      const allowed = yield* run(
        "https://public.test/start",
        "GET",
        { redirectValidator: (url) => (seen.push(url), undefined) },
        (spec) =>
          spec.path === "/start"
            ? respond(302, [header("location", "/next")])
            : respond(200, [], "ok"),
        table,
      );
      expect([body(allowed.result), seen]).toEqual(["ok", ["https://public.test/next"]]);
      const failed = yield* run(
        "https://public.test/start",
        "GET",
        { redirectValidator: () => decodeURIComponent("%") /* raises URIError */ },
        () => respond(302, [header("location", "/next")]),
        table,
      );
      expect(failed.result).toBe(":redirect_policy_failed");
    }),
  );

  it.effect(
    "dies like the Elixir FunctionClauseError for a same-origin redirect to a scheme without a default port",
    () =>
      Effect.gen(function* () {
        const client = scriptedClient(() =>
          respond(302, [header("location", "mailto:x@example.com")]),
        );
        const exit = yield* Effect.gen(function* () {
          const transport = yield* OutboundTransport;
          return yield* transport.request("https://public.test/start", "GET", {
            sameOrigin: "https://public.test",
          });
        }).pipe(
          Effect.provide(transportLayer(client.layer, tableResolver(table).layer)),
          Effect.exit,
        );
        // A defect, not a typed failure: Elixir raises FunctionClauseError here.
        expect(
          exit._tag === "Failure"
            ? Cause.hasDies(exit.cause) && !Cause.hasFails(exit.cause)
            : false,
        ).toBe(true);
        const plain = yield* run(
          "https://public.test/start",
          "GET",
          {},
          () => respond(302, [header("location", "mailto:x@example.com")]),
          table,
        );
        expect(plain.result).toBe(":invalid_scheme");
      }),
  );
});

describe("request POST bodies", () => {
  const table: Table = { "webhook.test": [publicIpv4], "other.test": [publicIpv4] };

  it.effect("never replays a POST across a redirect", () =>
    Effect.map(
      run(
        "https://webhook.test/start",
        "POST",
        { body: "{}" },
        () => respond(307, [header("location", "/next")]),
        table,
      ),
      (outcome) => {
        expect(outcome.result).toBe(":post_redirect_not_allowed");
        expect(Arr.map(outcome.specs, specUrl)).toEqual(["https://webhook.test/start"]);
      },
    ),
  );

  it.effect("passes the exact bounded bytes and refuses redirects before a second request", () =>
    Effect.map(
      run(
        "https://webhook.test/receiver",
        "POST",
        {
          body: '{"event":"verification"}',
          headers: [["content-type", "application/json"]],
          maxRedirects: 0,
          maxRequestBodySize: 65_536,
        },
        () => respond(302, [header("location", "https://other.test/receiver")]),
        table,
      ),
      (outcome) => {
        expect(outcome.result).toBe(":too_many_redirects");
        expect(
          Arr.map(outcome.specs, (spec) => [
            spec.method,
            spec.body === null ? null : bytesText(spec.body),
            spec.headers,
          ]),
        ).toEqual([
          [
            "POST",
            '{"event":"verification"}',
            [
              ["content-length", "24"],
              ["host", "webhook.test"],
              ["accept-encoding", "identity"],
              ["content-type", "application/json"],
            ],
          ],
        ]);
      },
    ),
  );

  it.effect("keeps a caller content-length header and sends no second one", () =>
    Effect.map(
      run(
        "https://webhook.test/",
        "POST",
        { body: "{}", headers: [["Content-Length", "2"]] },
        () => respond(204),
        table,
      ),
      (outcome) =>
        expect(outcome.specs[0]?.headers).toEqual([
          ["host", "webhook.test"],
          ["accept-encoding", "identity"],
          ["Content-Length", "2"],
        ]),
    ),
  );

  it.effect("rejects an oversized request body before it resolves or connects", () =>
    Effect.map(
      run(
        "https://webhook.test/receiver",
        "POST",
        { body: "12345", maxRequestBodySize: 4 },
        () => respond(200),
        table,
      ),
      (outcome) =>
        expect(outcome).toEqual({
          result: "{:request_body_too_large, 4}",
          specs: [],
          closed: [],
          queries: [],
        }),
    ),
  );

  it.effect(
    "accepts a body at the limit, counts bytes, and refuses a body for another method",
    () =>
      Effect.gen(function* () {
        const atLimit = yield* run(
          "https://webhook.test/",
          "POST",
          { body: "1234", maxRequestBodySize: 4 },
          () => respond(204),
          table,
        );
        expect(statusAndBody(atLimit.result)).toEqual([204, ""]);
        const utf8 = yield* run(
          "https://webhook.test/",
          "POST",
          { body: "éé", maxRequestBodySize: 3 },
          () => respond(204),
          table,
        );
        expect(utf8.result).toBe("{:request_body_too_large, 3}");
        const defaultLimit = yield* run(
          "https://webhook.test/",
          "POST",
          { body: Str.repeat("x", 65_537) },
          () => respond(204),
          table,
        );
        expect(defaultLimit.result).toBe("{:request_body_too_large, 65536}");
        const get = yield* run(
          "https://webhook.test/",
          "GET",
          { body: "x" },
          () => respond(200),
          table,
        );
        expect([get.result, get.specs]).toEqual([":request_body_not_allowed", []]);
        const getEmpty = yield* run(
          "https://webhook.test/",
          "GET",
          { body: "" },
          () => respond(200),
          table,
        );
        expect(getEmpty.specs[0]?.body).toBeNull();
      }),
  );
});

describe("request destination pinning", () => {
  it.effect("connects to the validated address without a second resolution (DNS rebinding)", () =>
    Effect.gen(function* () {
      const queries: Array<string> = [];
      const client = scriptedClient(() => respond(200, [], "ok"));
      const resolver = functionResolver((host, family) => {
        queries.push(`${host}/${family}`);
        if (family === "inet6") return Effect.succeed([]);
        // The first answer is public. Every later answer is private.
        return Effect.succeed([
          address(
            Arr.filter(queries, (query) => Str.endsWith(query, "/inet")).length === 1
              ? publicIpv4
              : privateIpv4,
          ),
        ]);
      });
      const response = yield* Effect.gen(function* () {
        const transport = yield* OutboundTransport;
        return yield* transport.request("https://rebind.test/page", "GET");
      }).pipe(Effect.provide(transportLayer(client.layer, resolver)), Effect.orDie);
      expect(bytesText(response.body)).toBe("ok");
      expect(queries).toEqual(["rebind.test/inet", "rebind.test/inet6"]);
      expect(Arr.map(client.log.specs, (spec) => [spec.address, spec.hostname])).toEqual([
        [publicIpv4, "rebind.test"],
      ]);
    }),
  );

  it.effect("resolves each redirect hop once and validates the new answers", () =>
    Effect.gen(function* () {
      const outcome = yield* run(
        "https://a.test/",
        "GET",
        {},
        (spec) =>
          spec.hostname === "a.test"
            ? respond(302, [header("location", "https://b.test/")])
            : respond(200, [], "b"),
        { "a.test": [publicIpv4], "b.test": ["8.8.8.8"] },
      );
      expect(body(outcome.result)).toBe("b");
      expect(outcome.queries).toEqual([
        ["a.test", "inet"],
        ["a.test", "inet6"],
        ["b.test", "inet"],
        ["b.test", "inet6"],
      ]);
      expect(Arr.map(outcome.specs, (spec) => spec.address)).toEqual([publicIpv4, "8.8.8.8"]);
    }),
  );

  it.effect("keeps the original host name for TLS and selects the socket family", () =>
    Effect.gen(function* () {
      const tls = yield* run("https://tls.test/page", "GET", {}, () => respond(200, [], "ok"), {
        "tls.test": [publicIpv4],
      });
      expect(
        Arr.map(tls.specs, (spec) => [
          spec.scheme,
          spec.address,
          spec.family,
          spec.hostname,
          spec.port,
        ]),
      ).toEqual([["https", publicIpv4, "inet", "tls.test", 443]]);
      const ipv6 = yield* run("http://ipv6.test/page", "GET", {}, () => respond(200, [], "ok"), {
        "ipv6.test": [publicIpv6],
      });
      expect(
        Arr.map(ipv6.specs, (spec) => [spec.scheme, spec.address, spec.family, spec.port]),
      ).toEqual([["http", publicIpv6, "inet6", 80]]);
    }),
  );

  it.effect("brackets IPv6 Host values and keeps the TLS host name without brackets", () =>
    Effect.gen(function* () {
      const cases = [
        [`https://[${publicIpv6}]/`, `[${publicIpv6}]`],
        [`https://[${publicIpv6}]:443/`, `[${publicIpv6}]`],
        [`https://[${publicIpv6}]:8443/`, `[${publicIpv6}]:8443`],
      ] as const;
      for (const [url, host] of cases) {
        const outcome = yield* run(url, "GET", {}, () => respond(200, [], "ok"));
        expect(
          Arr.map(outcome.specs, (spec) => [spec.headers[0], spec.hostname, spec.address]),
        ).toEqual([[["host", host], publicIpv6, publicIpv6]]);
      }
    }),
  );

  it.effect("sends the path with the query, and / for an empty path", () =>
    Effect.gen(function* () {
      const table: Table = { "public.test": [publicIpv4] };
      const paths = yield* Effect.forEach(
        [
          "https://public.test",
          "https://public.test/?",
          "https://public.test/a?b=c#frag",
          "http://public.test:8080?x",
        ],
        (url) =>
          Effect.map(
            run(url, "GET", {}, () => respond(200), table),
            (outcome) => [outcome.specs[0]?.path, outcome.specs[0]?.headers[0]],
          ),
      );
      expect(paths).toEqual([
        ["/", ["host", "public.test"]],
        ["/?", ["host", "public.test"]],
        ["/a?b=c", ["host", "public.test"]],
        ["/?x", ["host", "public.test:8080"]],
      ]);
    }),
  );

  it.effect("reports the final URL in the Elixir form", () =>
    Effect.map(
      run("HTTPS://Public.test:443", "GET", {}, () => respond(200), {
        "Public.test": [publicIpv4],
      }),
      (outcome) =>
        expect(typeof outcome.result === "string" ? outcome.result : outcome.result.finalUrl).toBe(
          "https://Public.test",
        ),
    ),
  );
});

describe("request response limits", () => {
  const table: Table = { "public.test": [publicIpv4] };

  it.effect("decodes gzip when an origin ignores the identity request header", () =>
    Effect.gen(function* () {
      const html = "<html><body>Barracuda-compatible content</body></html>";
      const compressed = gzipSync(html);
      const outcome = yield* run(
        "https://public.test/",
        "GET",
        {},
        () =>
          respond(
            200,
            [
              header("content-encoding", "gzip"),
              header("content-length", String(compressed.length)),
              header("x-a", "1"),
            ],
            compressed,
          ),
        table,
      );
      expect(body(outcome.result)).toBe(html);
      expect(typeof outcome.result === "string" ? {} : outcome.result.headers).toEqual({
        "x-a": "1",
      });
      expect(outcome.specs[0]?.headers[1]).toEqual(["accept-encoding", "identity"]);
    }),
  );

  it.effect(
    "accepts identity and a padded mixed-case gzip value, and refuses other encodings",
    () =>
      Effect.gen(function* () {
        const identity = yield* run(
          "https://public.test/",
          "GET",
          {},
          () => respond(200, [header("content-encoding", "Identity")], "plain"),
          table,
        );
        expect(body(identity.result)).toBe("plain");
        const padded = yield* run(
          "https://public.test/",
          "GET",
          {},
          () => respond(200, [header("content-encoding", " GZip ")], gzipSync("x")),
          table,
        );
        expect(body(padded.result)).toBe("x");
        const br = yield* run(
          "https://public.test/",
          "GET",
          {},
          () => respond(200, [header("content-encoding", "BR")], "x"),
          table,
        );
        expect(br.result).toBe('{:unsupported_content_encoding, "br"}');
      }),
  );

  it.effect("bounds the decoded size of a gzip response", () =>
    Effect.map(
      run(
        "https://public.test/",
        "GET",
        { maxBodySize: 64 },
        () => respond(200, [header("content-encoding", "gzip")], gzipSync(Str.repeat("x", 1_000))),
        table,
      ),
      (outcome) => expect(outcome.result).toBe("{:body_too_large, 64}"),
    ),
  );

  it.effect("rejects a malformed gzip response", () =>
    Effect.map(
      run(
        "https://public.test/",
        "GET",
        {},
        () => respond(200, [header("content-encoding", "gzip")], "not gzip"),
        table,
      ),
      (outcome) => expect(outcome.result).toBe(":invalid_content_encoding"),
    ),
  );

  it.effect("ignores declared lengths and data for bodyless statuses and HEAD", () =>
    Effect.gen(function* () {
      for (const status of [100, 199, 204, 304]) {
        const outcome = yield* run(
          "https://public.test/",
          "GET",
          { maxBodySize: 8 },
          () => respond(status, [header("content-length", "32")], Str.repeat("x", 32)),
          table,
        );
        expect(statusAndBody(outcome.result)).toEqual([status, ""]);
      }
      const head = yield* run(
        "https://public.test/",
        "HEAD",
        { maxBodySize: 8 },
        () =>
          respond(
            200,
            [header("content-encoding", "gzip"), header("content-length", "32")],
            Str.repeat("x", 32),
          ),
        table,
      );
      expect(statusAndBody(head.result)).toEqual([200, ""]);
    }),
  );

  it.effect("rejects a declared length over the limit and a length that is not an integer", () =>
    Effect.gen(function* () {
      const over = yield* run(
        "https://public.test/",
        "GET",
        { maxBodySize: 8 },
        () => respond(200, [header("content-length", "9")]),
        table,
      );
      expect(over.result).toBe("{:body_too_large, 8}");
      const huge = yield* run(
        "https://public.test/",
        "GET",
        {},
        () => respond(200, [header("content-length", "99999999999999999999")]),
        table,
      );
      expect(huge.result).toBe("{:body_too_large, 2000000}");
      const at = yield* run(
        "https://public.test/",
        "GET",
        { maxBodySize: 8 },
        () => respond(200, [header("content-length", "8")], "12345678"),
        table,
      );
      expect(body(at.result)).toBe("12345678");
      const invalid = yield* run(
        "https://public.test/",
        "GET",
        {},
        () => respond(200, [header("content-length", "12abc")]),
        table,
      );
      expect(invalid.result).toBe(":invalid_content_length");
      const signed = yield* run(
        "https://public.test/",
        "GET",
        {},
        () => respond(200, [header("content-length", "+2")], "ok"),
        table,
      );
      expect(body(signed.result)).toBe("ok");
    }),
  );

  it.effect(
    "stops a streamed body at the chunk that passes the limit and closes the connection",
    () =>
      Effect.map(
        run(
          "https://public.test/",
          "GET",
          { maxBodySize: 8 },
          () =>
            reads(
              events(
                { type: "status", status: 200 },
                { type: "headers", headers: [] },
                { type: "data", data: encode("abcd") },
              ),
              events({ type: "data", data: encode("efgh") }),
              events({ type: "data", data: encode("i") }),
            ),
          table,
        ),
        (outcome) => {
          expect(outcome.result).toBe("{:body_too_large, 8}");
          expect(outcome.closed).toEqual([0]);
        },
      ),
  );

  it.effect("reads a body at the limit and stops at the done event", () =>
    Effect.map(
      run(
        "https://public.test/",
        "GET",
        { maxBodySize: 8 },
        () =>
          reads(
            events(
              { type: "status", status: 200 },
              { type: "headers", headers: [] },
              { type: "data", data: encode("abcd") },
            ),
            events(
              { type: "data", data: encode("efgh") },
              { type: "other" },
              { type: "done" },
              { type: "data", data: encode("ignored") },
            ),
          ),
        table,
      ),
      (outcome) => expect(body(outcome.result)).toBe("abcdefgh"),
    ),
  );

  it.effect("drops the headers of an interim response and merges trailers", () =>
    Effect.map(
      run(
        "https://public.test/",
        "GET",
        {},
        () =>
          reads(
            events(
              { type: "status", status: 103 },
              {
                type: "headers",
                headers: [header("link", "</a>"), header("content-length", "100")],
              },
            ),
            events(
              { type: "status", status: 200 },
              {
                type: "headers",
                headers: [header("Set-Cookie", "a"), header("set-cookie", "b"), header("x-a", "1")],
              },
              { type: "data", data: encode("ok") },
              { type: "headers", headers: [header("x-a", "2"), header("x-trailer", "t")] },
              { type: "done" },
            ),
          ),
        table,
      ),
      (outcome) =>
        expect(
          typeof outcome.result === "string" ? outcome.result : outcome.result.headers,
        ).toEqual({ "set-cookie": "a, b", "x-a": "2", "x-trailer": "t" }),
    ),
  );

  it.effect("turns an error event and a failed read into transport errors", () =>
    Effect.gen(function* () {
      const event = yield* run(
        "https://public.test/",
        "GET",
        { maxRetries: 0 },
        () =>
          reads(
            events(
              { type: "status", status: 200 },
              { type: "error", reason: new PosixReason({ name: "closed" }) },
            ),
          ),
        table,
      );
      expect(event.result).toBe("%Req.TransportError{reason: :closed}");
      const read = yield* run(
        "https://public.test/",
        "GET",
        { maxRetries: 0 },
        () =>
          reads(
            events({ type: "status", status: 200 }),
            failRead(new PosixReason({ name: "timeout" })),
          ),
        table,
      );
      expect([read.result, read.closed]).toEqual(["%Req.TransportError{reason: :timeout}", [0]]);
    }),
  );
});

describe("request status-only responses", () => {
  const table: Table = { "public.test": [publicIpv4] };

  it.effect("ignores the body size and encoding only when the body is not read", () =>
    Effect.gen(function* () {
      const modes: ReadonlyArray<readonly [number, boolean | "success"]> = [
        [200, false],
        [410, false],
        [413, false],
        [400, "success"],
        [503, "success"],
      ];
      for (const [status, mode] of modes) {
        const reply = respond(
          status,
          [header("content-length", "999999"), header("content-encoding", "unsupported")],
          Str.repeat("x", 4_097),
        );
        const skipped = yield* run(
          "https://public.test/events",
          "POST",
          { body: "{}", maxBodySize: 4_096, readResponseBody: mode },
          () => reply,
          table,
        );
        expect(statusAndBody(skipped.result)).toEqual([status, ""]);
        const read = yield* run(
          "https://public.test/events",
          "POST",
          { body: "{}", maxBodySize: 4_096 },
          () => reply,
          table,
        );
        expect(read.result).toBe("{:body_too_large, 4096}");
      }
      const success = yield* run(
        "https://public.test/events",
        "POST",
        { body: "{}", readResponseBody: "success" },
        () => respond(200, [], "ok"),
        table,
      );
      expect(body(success.result)).toBe("ok");
      const edge = yield* run(
        "https://public.test/events",
        "POST",
        { body: "{}", readResponseBody: "success" },
        () => respond(299, [], "edge"),
        table,
      );
      expect(body(edge.result)).toBe("edge");
      const below = yield* run(
        "https://public.test/events",
        "POST",
        { body: "{}", readResponseBody: "success" },
        () => respond(199, [], "x"),
        table,
      );
      expect(statusAndBody(below.result)).toEqual([199, ""]);
    }),
  );
});

describe("request retries", () => {
  const table: Table = { "seam.example": [publicIpv4] };

  it.effect("retries a timeout, a refused connection and a closed connection once", () =>
    Effect.gen(function* () {
      for (const name of ["timeout", "econnrefused", "closed"]) {
        const outcome = yield* run(
          "https://seam.example/page",
          "GET",
          {},
          (_spec, index) =>
            index === 0 ? openError(new PosixReason({ name })) : respond(200, [], "ok"),
          table,
        );
        expect(body(outcome.result)).toBe("ok");
        expect(Arr.map(outcome.specs, (spec) => spec.exchange)).toEqual([
          { request: 1, attempt: 0 },
          { request: 1, attempt: 1 },
        ]);
      }
    }),
  );

  it.effect(
    "does not retry other errors, a second failure, a body error, or with maxRetries 0",
    () =>
      Effect.gen(function* () {
        const other = yield* run(
          "https://seam.example/page",
          "GET",
          {},
          () => openError(new PosixReason({ name: "ehostunreach" })),
          table,
        );
        expect([other.result, other.specs.length]).toEqual([
          "%Req.TransportError{reason: :ehostunreach}",
          1,
        ]);
        const twice = yield* run(
          "https://seam.example/page",
          "GET",
          {},
          () => openError(new PosixReason({ name: "closed" })),
          table,
        );
        expect([twice.result, twice.specs.length]).toEqual([
          "%Req.TransportError{reason: :closed}",
          2,
        ]);
        const three = yield* run(
          "https://seam.example/page",
          "GET",
          { maxRetries: 2 },
          () => openError(new PosixReason({ name: "closed" })),
          table,
        );
        expect(three.specs.length).toBe(3);
        const none = yield* run(
          "https://seam.example/page",
          "GET",
          { maxRetries: 0 },
          () => openError(new PosixReason({ name: "closed" })),
          table,
        );
        expect(none.specs.length).toBe(1);
        // `attempt < max_retries`: a negative limit gives no retry.
        const negative = yield* run(
          "https://seam.example/page",
          "GET",
          { maxRetries: -1 },
          () => openError(new PosixReason({ name: "closed" })),
          table,
        );
        expect(negative.specs.length).toBe(1);
        const tooLarge = yield* run(
          "https://seam.example/page",
          "GET",
          { maxBodySize: 1 },
          () => respond(200, [], "ok"),
          table,
        );
        expect([tooLarge.result, tooLarge.specs.length]).toEqual(["{:body_too_large, 1}", 1]);
      }),
  );

  it.effect("retries a failed read of the response", () =>
    Effect.map(
      run(
        "https://seam.example/page",
        "GET",
        {},
        (_spec, index) =>
          index === 0
            ? reads(failRead(new PosixReason({ name: "closed" })))
            : respond(200, [], "ok"),
        table,
      ),
      (outcome) => {
        expect(body(outcome.result)).toBe("ok");
        expect(outcome.closed).toEqual([0, 1]);
      },
    ),
  );

  it.effect("maps TLS, protocol and other client failures as the Elixir transport does", () =>
    Effect.gen(function* () {
      const reasons = [
        [new TlsReason({ detail: "CERT_HAS_EXPIRED" }), "tls_error", 1],
        [new ProtocolReason({ name: "invalid_header" }), "transport_error", 1],
        [new OtherReason({ detail: "raised" }), "transport_error", 1],
      ] as const;
      for (const [reason, expected, attempts] of reasons) {
        const outcome = yield* run(
          "https://seam.example/page",
          "GET",
          {},
          () => openError(reason, "request"),
          table,
        );
        expect([outcome.result, outcome.specs.length]).toEqual([
          `%Req.TransportError{reason: :${expected}}`,
          attempts,
        ]);
      }
    }),
  );

  it.effect(
    "numbers the attempts of a redirect chain in one exchange, and each request gets its own number",
    () =>
      Effect.gen(function* () {
        const client = scriptedClient((spec) =>
          spec.path === "/page"
            ? respond(301, [header("location", "/next")])
            : respond(200, [], "next"),
        );
        const first = yield* Effect.gen(function* () {
          const transport = yield* OutboundTransport;
          const response = yield* transport.request("https://seam.example/page", "GET");
          yield* transport.request("https://seam.example/next", "GET");
          return response;
        }).pipe(
          Effect.provide(transportLayer(client.layer, tableResolver(table).layer)),
          Effect.orDie,
        );
        expect([first.finalUrl, bytesText(first.body)]).toEqual([
          "https://seam.example/next",
          "next",
        ]);
        expect(Arr.map(client.log.specs, (spec) => spec.exchange)).toEqual([
          { request: 1, attempt: 0 },
          { request: 1, attempt: 1 },
          { request: 2, attempt: 0 },
        ]);
      }),
  );
});

describe("request deadline", () => {
  it.effect("covers a stalled DNS lookup and connects nothing after the deadline", () =>
    Effect.gen(function* () {
      const client = scriptedClient(() => respond(200, [], "ok"));
      const fiber = yield* Effect.gen(function* () {
        const transport = yield* OutboundTransport;
        return yield* transport
          .request("https://stalled.test", "GET", { totalTimeoutMillis: 30 })
          .pipe(Effect.catch((error) => Effect.succeed(elixirTerm(error))));
      }).pipe(
        Effect.provide(
          transportLayer(
            client.layer,
            functionResolver(() => Effect.never),
          ),
        ),
        Effect.forkChild,
      );
      yield* TestClock.adjust(31);
      expect(yield* Fiber.join(fiber)).toBe("%Req.TransportError{reason: :timeout}");
      expect(client.log.specs).toEqual([]);
    }),
  );

  it.effect(
    "returns a fast response within the deadline and refuses a deadline that is not a positive integer",
    () =>
      Effect.gen(function* () {
        const table: Table = { "fast.test": [publicIpv4] };
        const fast = yield* run(
          "https://fast.test",
          "GET",
          { totalTimeoutMillis: 1_000 },
          () => respond(200, [], "ok"),
          table,
        );
        expect(body(fast.result)).toBe("ok");
        for (const timeout of [0, -1, 1.5]) {
          const invalid = yield* run(
            "https://fast.test",
            "GET",
            { totalTimeoutMillis: timeout },
            () => respond(200),
            table,
          );
          expect([invalid.result, invalid.specs]).toEqual([":invalid_total_timeout", []]);
        }
      }),
  );

  it.effect("closes the connection of an attempt that the deadline stops", () =>
    Effect.gen(function* () {
      const client = scriptedClient(() => reads(events({ type: "status", status: 200 })));
      const fiber = yield* Effect.gen(function* () {
        const transport = yield* OutboundTransport;
        return yield* transport
          .request("https://slow.test", "GET", { totalTimeoutMillis: 50 })
          .pipe(Effect.catch((error) => Effect.succeed(elixirTerm(error))));
      }).pipe(
        Effect.provide(
          transportLayer(client.layer, tableResolver({ "slow.test": [publicIpv4] }).layer),
        ),
        Effect.forkChild,
      );
      yield* TestClock.adjust(51);
      expect(yield* Fiber.join(fiber)).toBe("%Req.TransportError{reason: :timeout}");
      expect(client.log.closed).toEqual([0]);
    }),
  );

  it.effect("passes the receive timeout to each read", () =>
    Effect.gen(function* () {
      const timeouts: Array<number> = [];
      const client = scriptedClient(() => respond(200, [], "ok"));
      yield* Effect.gen(function* () {
        const transport = yield* OutboundTransport;
        yield* transport.request("https://public.test/", "GET", {
          receiveTimeoutMillis: 1234,
          connectTimeoutMillis: 77,
        });
      }).pipe(
        Effect.provide(
          transportLayer(client.layer, tableResolver({ "public.test": [publicIpv4] }).layer),
        ),
        Effect.orDie,
      );
      timeouts.push(client.log.specs[0]?.connectTimeoutMillis ?? 0);
      expect(timeouts).toEqual([77]);
    }),
  );
});

describe("request DNS errors", () => {
  it.effect("reports a failed resolution as nxdomain", () =>
    Effect.map(
      run("https://missing.test/", "GET", {}, () => respond(200)),
      (outcome) => expect(outcome.result).toBe("%Req.TransportError{reason: :nxdomain}"),
    ),
  );
});

describe("tcpReachable", () => {
  it.effect("probes the pinned address of a validated URL only", () =>
    Effect.gen(function* () {
      const probes: Array<string> = [];
      const probe = (ok: boolean): Layer.Layer<TcpProbe> =>
        Layer.succeed(TcpProbe)(
          TcpProbe.of({
            probe: (target, port, timeout) =>
              Effect.suspend(() => {
                probes.push(`${format(target)}:${port}:${timeout}`);
                return ok
                  ? Effect.void
                  : Effect.fail(new TcpProbeError({ reason: "econnrefused" }));
              }),
          }),
        );
      const reachable = (
        url: string,
        ok: boolean,
        options: TransportOptions = {},
      ): Effect.Effect<boolean> =>
        Effect.gen(function* () {
          const transport = yield* OutboundTransport;
          return yield* transport.tcpReachable(url, options);
        }).pipe(
          Effect.provide(
            transportLayer(
              scriptedClient(() => respond(200)).layer,
              tableResolver({ "seam.example": [publicIpv4] }).layer,
              probe(ok),
            ),
          ),
        );
      expect(yield* reachable("https://seam.example", true)).toBe(true);
      expect(
        yield* reachable("http://seam.example:8080", true, { connectTimeoutMillis: 500 }),
      ).toBe(true);
      expect(yield* reachable("https://seam.example", false)).toBe(false);
      expect(yield* reachable("not-a-url", true)).toBe(false);
      expect(yield* reachable("https://", true)).toBe(false);
      expect(yield* reachable("http://10.0.0.1", true)).toBe(false);
      expect(probes).toEqual([
        `${publicIpv4}:443:5000`,
        `${publicIpv4}:8080:500`,
        `${publicIpv4}:443:5000`,
      ]);
    }),
  );
});

describe("the client seam", () => {
  it.effect("sends the request through the configured client and closes the connection", () =>
    Effect.map(
      run(
        "https://seam.example/page",
        "GET",
        { headers: [["user-agent", "Agent/1.0"]] },
        () => respond(200, [header("x-a", "1")], "ok"),
        { "seam.example": [publicIpv4] },
      ),
      (outcome) => {
        expect(
          typeof outcome.result === "string"
            ? outcome.result
            : [
                outcome.result.status,
                bytesText(outcome.result.body),
                outcome.result.finalUrl,
                outcome.result.headers,
              ],
        ).toEqual([200, "ok", "https://seam.example/page", { "x-a": "1" }]);
        expect(
          Arr.map(outcome.specs, (spec) => [
            spec.method,
            spec.path,
            spec.address,
            spec.headers,
            spec.body,
            spec.connectTimeoutMillis,
          ]),
        ).toEqual([
          [
            "GET",
            "/page",
            publicIpv4,
            [
              ["host", "seam.example"],
              ["accept-encoding", "identity"],
              ["user-agent", "Agent/1.0"],
            ],
            null,
            5_000,
          ],
        ]);
        expect(outcome.closed).toEqual([0]);
      },
    ),
  );
});
