/**
 * The replay seams and the parity check on the synthetic recordings of
 * `recordings/generate.exs`: the Elixir recorder scanned local fixture
 * sites. The real recordings run in the parity lane only
 * (`pnpm test:parity`).
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { fileURLToPath } from "node:url";
import { bytesText } from "../src/Bytes.ts";
import { elixirTerm } from "../src/Errors.ts";
import { OutboundTransport, outboundTransportLayer } from "../src/OutboundTransport.ts";
import { callerHeaders, compareRecording } from "../src/replay/Parity.ts";
import {
  type DnsEntry,
  type HttpEntry,
  loadRecording,
  type Recording,
} from "../src/replay/Recording.ts";
import { makeReplay, type ReplayReport } from "../src/replay/Replay.ts";
import { format } from "../src/IpAddress.ts";
import { Resolver } from "../src/Resolver.ts";
import { address } from "./support/fakes.ts";

const directory = (name: string): string =>
  fileURLToPath(new URL(`./recordings/${name}`, import.meta.url));

const load = (name: string): Promise<Recording> =>
  Effect.runPromise(loadRecording(directory(name)).pipe(Effect.provide(NodeServices.layer)));

const fixtureSite = await load("fixture-site");
const closingSite = await load("closing-site");

const loopback = address("127.0.0.1");

describe("the parity check on synthetic recordings", () => {
  it.effect("every recorded request of the fixture sites gives the recorded attempts", () =>
    Effect.gen(function* () {
      for (const recording of [fixtureSite, closingSite]) {
        const result = yield* compareRecording(recording);
        expect(result.requests.length).toBeGreaterThan(30);
        expect(Arr.filter(result.requests, (request) => request.optionSet === null)).toEqual([]);
      }
    }),
  );

  it.effect("finds a difference when a recorded redirect hop has other headers", () =>
    Effect.gen(function* () {
      // Request 24 follows /robots.txt to /robots-final.txt. The hop carries the caller headers of the first attempt.
      const hop = Arr.findFirst(
        fixtureSite.file.http,
        (entry) => entry.request_number === 24 && entry.attempt === 1,
      );
      if (hop._tag === "None")
        return yield* Effect.die(new Error("the fixture has no redirect hop"));
      const changed: HttpEntry = {
        ...hop.value,
        request: {
          ...hop.value.request,
          headers: [...hop.value.request.headers, ["x-extra", "1"]],
        },
      };
      const http = Arr.map(fixtureSite.file.http, (entry) =>
        entry.id === changed.id ? changed : entry,
      );
      const result = yield* compareRecording({
        ...fixtureSite,
        file: { ...fixtureSite.file, http },
      });
      const request = Arr.findFirst(result.requests, (entry) => entry.requestNumber === 24);
      expect(
        request._tag === "Some"
          ? [request.value.optionSet, request.value.differences[0]?.field]
          : "missing",
      ).toEqual([null, "headers"]);
    }),
  );

  it.effect(
    "finds a difference when the recording holds an attempt that the port does not make",
    () =>
      Effect.gen(function* () {
        // Request 7 follows /openapi.json through 5 hops. A sixth recorded hop is one the port never makes.
        const hops = Arr.filter(fixtureSite.file.http, (entry) => entry.request_number === 7);
        const last = hops.at(-1);
        if (last === undefined) return;
        const extra: HttpEntry = { ...last, id: 10_000, attempt: last.attempt + 1 };
        const result = yield* compareRecording({
          ...fixtureSite,
          file: { ...fixtureSite.file, http: [...fixtureSite.file.http, extra] },
        });
        const request = Arr.findFirst(result.requests, (entry) => entry.requestNumber === 7);
        expect(request._tag === "Some" ? request.value.differences[0]?.field : "missing").toBe(
          "count",
        );
      }),
  );

  it("removes the transport prefix from the recorded headers", () => {
    const [first] = fixtureSite.file.http;
    expect(first === undefined ? [] : callerHeaders(first)).toEqual([
      ["user-agent", "Mozilla/5.0 (compatible; IsAgentReady/1.0; +https://isagentready.com)"],
    ]);
  });
});

/** Runs requests in order on the replay of a whole recording. */
const replayRequests = (
  recording: Recording,
  requests: ReadonlyArray<readonly [string, "GET" | "POST", accept?: string]>,
): Effect.Effect<{
  readonly results: ReadonlyArray<string>;
  readonly report: ReplayReport;
}> => {
  const replay = makeReplay(recording, { stall: "interrupt" });
  return Effect.gen(function* () {
    const transport = yield* OutboundTransport;
    const results = yield* Effect.forEach(requests, ([url, method, accept]) =>
      transport
        .request(url, method, {
          headers: [
            ["user-agent", "Mozilla/5.0 (compatible; IsAgentReady/1.0; +https://isagentready.com)"],
            ...(accept === undefined ? [] : [["accept", accept] as const]),
          ],
          trustedAddresses: [loopback],
          maxBodySize: 50_000,
        })
        .pipe(
          Effect.map(
            (response) => `${response.status} ${Str.slice(bytesText(response.body), 0, 20)}`,
          ),
          Effect.catch((error) => Effect.succeed(elixirTerm(error))),
        ),
    );
    return { results, report: yield* replay.report };
  }).pipe(Effect.provide(outboundTransportLayer.pipe(Layer.provide(replay.layer))));
};

describe("the replay seams", () => {
  // The recorded scan URL ends with "/".
  const base = Str.slice(fixtureSite.file.url, 0, -1);

  it.effect("answer the requests of a scan from the recording without a miss", () =>
    Effect.gen(function* () {
      const { results, report } = yield* replayRequests(fixtureSite, [
        [`${base}/`, "GET"],
        [`${base}/robots.txt`, "GET"],
        [`${base}/sitemap.xml`, "GET"],
        [`${base}/openapi.json`, "GET"],
        [`${base}/llms.txt`, "GET"],
        [`${base}/llms-full.txt`, "GET"],
        [`${base}/.well-known/agent-card.json`, "GET", "application/json"],
        [`${base}/.well-known/mcp.json`, "GET", "application/json"],
      ]);
      expect(results).toEqual([
        "200 <!doctype html>\n<htm",
        "200 User-agent: *\nAllow:",
        '200 <?xml version="1.0"?',
        ":too_many_redirects",
        "{:body_too_large, 50000}",
        "{:body_too_large, 50000}",
        '200 {"name":"Fixture age',
        '200 {"name":"fixture"}',
      ]);
      expect(report.misses).toEqual([]);
      expect(report.headerDifferences).toEqual([]);
      expect(report.stalled).toEqual([]);
    }),
  );

  it.effect("repeat the recorded retry of a refused connection", () =>
    Effect.gen(function* () {
      const { results, report } = yield* replayRequests(fixtureSite, [
        ["https://dns.google/resolve?name=_index._agents.site.test&type=SVCB", "GET"],
      ]);
      expect(results).toEqual(["%Req.TransportError{reason: :econnrefused}"]);
      expect(Arr.map(report.attempts, (attempt) => attempt.entry?.attempt)).toEqual([0, 1]);
    }),
  );

  it.effect("report a miss and a header difference", () =>
    Effect.gen(function* () {
      const { results, report } = yield* replayRequests(fixtureSite, [
        [`${base}/not-recorded`, "GET"],
      ]);
      expect(results).toEqual(["%Req.TransportError{reason: :replay_miss}"]);
      // `replay_miss` is not a reason for a retry, so the transport makes one attempt.
      expect(Arr.map(report.misses, (miss) => miss.kind)).toEqual(["http"]);
      const replay = makeReplay(fixtureSite);
      const differences = yield* Effect.gen(function* () {
        const transport = yield* OutboundTransport;
        yield* transport
          .request(`${base}/`, "GET", { trustedAddresses: [loopback] })
          .pipe(Effect.ignore);
        return (yield* replay.report).headerDifferences;
      }).pipe(Effect.provide(outboundTransportLayer.pipe(Layer.provide(replay.layer))));
      expect(differences.length).toBe(1);
    }),
  );

  it.effect("replay the page fetch of a site that closes every connection", () =>
    Effect.gen(function* () {
      const { results, report } = yield* replayRequests(closingSite, [
        [closingSite.file.url, "GET"],
      ]);
      expect(results).toEqual(["%Req.TransportError{reason: :closed}"]);
      expect(report.attempts.length).toBe(2);
    }),
  );
});

/** The fixture site with other recorded DNS answers. */
const withDns = (dns: ReadonlyArray<DnsEntry>): Recording => ({
  ...fixtureSite,
  file: { ...fixtureSite.file, dns },
});

describe("the recorded DNS answers of a replay", () => {
  const base = Str.slice(fixtureSite.file.url, 0, -1);
  const host = "site.test";
  const answer = (id: number, ...addresses: ReadonlyArray<string>): DnsEntry => ({
    id,
    host,
    family: "inet",
    result: { result: "ok", addresses },
  });
  const failure: DnsEntry = {
    id: 2,
    host,
    family: "inet",
    result: { result: "error", error: { module: null, reason: "timeout", inspect: ":timeout" } },
  };
  /** A lookup that the deadline of the recorded scan stopped. */
  const stalled = (id: number): DnsEntry => ({ id, host, family: "inet", result: null });

  /** The outcome of `count` lookups of `name`, and the report of the replay. */
  const lookups = (dns: ReadonlyArray<DnsEntry>, count: number, name = host) => {
    const replay = makeReplay(withDns(dns), { stall: "interrupt" });
    return Effect.gen(function* () {
      const resolver = yield* Resolver;
      const outcomes = yield* Effect.forEach(Arr.range(1, count), () =>
        resolver.resolve(name, "inet").pipe(
          Effect.map((addresses) => Arr.join(Arr.map(addresses, format), " ")),
          Effect.catch((error) => Effect.succeed(error.reason)),
          Effect.exit,
          Effect.map(
            Exit.match({
              onSuccess: (outcome) => outcome,
              onFailure: (cause) => (Cause.hasInterruptsOnly(cause) ? "interrupted" : "defect"),
            }),
          ),
        ),
      );
      return { outcomes, report: yield* replay.report };
    }).pipe(Effect.provide(replay.layer));
  };

  it.effect("answer a recorded request after a request that the recording does not hold", () =>
    Effect.gen(function* () {
      const { results, report } = yield* replayRequests(withDns([answer(1, "127.0.0.1")]), [
        [`${base}/not-recorded`, "GET"],
        [`${base}/`, "GET"],
      ]);
      expect(results).toEqual([
        "%Req.TransportError{reason: :replay_miss}",
        "200 <!doctype html>\n<htm",
      ]);
      // The added request gives its answer back, so no lookup of an address runs out.
      expect(Arr.filter(report.misses, (miss) => miss.key !== `${host} inet6`)).toEqual([
        { kind: "http", key: `GET ${base}/not-recorded -` },
      ]);
    }),
  );

  it.effect("stay with the recorded requests when the answers of a host differ", () =>
    Effect.gen(function* () {
      const dns = [answer(1, "127.0.0.1"), failure, answer(3, "127.0.0.1")];
      const recorded = [
        [`${base}/`, "GET"],
        [`${base}/about`, "GET"],
        [`${base}/`, "GET"],
      ] as const;
      const expected = [
        "200 <!doctype html>\n<htm",
        "%Req.TransportError{reason: :nxdomain}",
        "200 <!doctype html>\n<htm",
      ];
      const same = yield* replayRequests(withDns(dns), recorded);
      expect(same.results).toEqual(expected);
      const added = yield* replayRequests(withDns(dns), [
        [`${base}/not-recorded`, "GET"],
        ...recorded,
      ]);
      expect(Arr.drop(added.results, 1)).toEqual(expected);
    }),
  );

  it.effect("stay used when only the retry of a recorded request is not in the recording", () =>
    Effect.gen(function* () {
      const url = "https://dns.google/resolve?name=_index._agents.site.test&type=SVCB";
      const google = (entry: DnsEntry): DnsEntry => ({ ...entry, host: "dns.google" });
      const recording = withDns(
        Arr.map([answer(1, "127.0.0.1"), answer(4, "127.0.0.1"), failure], google),
      );
      const http = Arr.filter(
        recording.file.http,
        (entry) => entry.request.url !== url || entry.attempt === 0,
      );
      const replay = makeReplay({ ...recording, file: { ...recording.file, http } });
      yield* Effect.gen(function* () {
        const transport = yield* OutboundTransport;
        const options = { trustedAddresses: [loopback] };
        const request = transport.request(url, "GET", options).pipe(
          Effect.as("a response"),
          Effect.catch((error) => Effect.succeed(elixirTerm(error))),
        );
        // This lookup takes the first answer, and no HTTP attempt follows it.
        yield* transport.validateUrl(url, options);
        expect(yield* request).toBe("%Req.TransportError{reason: :replay_miss}");
        // The next lookup gets the third answer, the recorded failure.
        expect(yield* request).toBe("%Req.TransportError{reason: :nxdomain}");
        const { attempts } = yield* replay.report;
        expect(Arr.map(attempts, (attempt) => attempt.spec.exchange.attempt)).toEqual([0, 1]);
      }).pipe(Effect.provide(outboundTransportLayer.pipe(Layer.provide(replay.layer))));
    }),
  );

  it.effect("come in the recorded order, and the last answer repeats", () =>
    Effect.gen(function* () {
      const { outcomes, report } = yield* lookups(
        [answer(1, "192.0.2.1"), failure, answer(3, "192.0.2.3")],
        5,
      );
      expect(outcomes).toEqual(["192.0.2.1", "timeout", "192.0.2.3", "192.0.2.3", "192.0.2.3"]);
      // The recording does not hold the two repeated lookups.
      expect(report.misses).toEqual([
        { kind: "dns", key: `${host} inet` },
        { kind: "dns", key: `${host} inet` },
      ]);
      expect(report.unused.dns).toBe(0);
    }),
  );

  it.effect("repeat the last lookup that finished, not a stalled lookup after it", () =>
    Effect.gen(function* () {
      const { outcomes, report } = yield* lookups([answer(1, "192.0.2.1"), stalled(2)], 4);
      expect(outcomes).toEqual(["192.0.2.1", "interrupted", "192.0.2.1", "192.0.2.1"]);
      expect(report.stalled).toEqual(["dns 2"]);
    }),
  );

  it.effect("stall each lookup of a host that never answered", () =>
    Effect.gen(function* () {
      const { outcomes, report } = yield* lookups([stalled(1)], 2);
      expect(outcomes).toEqual(["interrupted", "interrupted"]);
      expect(report.stalled).toEqual(["dns 1", "dns 1"]);
      expect(report.misses).toEqual([{ kind: "dns", key: `${host} inet` }]);
    }),
  );

  it.effect("miss for a host that the recording does not hold", () =>
    Effect.gen(function* () {
      const { outcomes, report } = yield* lookups([answer(1, "192.0.2.1")], 2, "other.test");
      expect(outcomes).toEqual(["replay_miss", "replay_miss"]);
      expect(report.misses).toEqual([
        { kind: "dns", key: "other.test inet" },
        { kind: "dns", key: "other.test inet" },
      ]);
    }),
  );
});

describe("the body files of a recording", () => {
  it.effect("reads and checks each body file once", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      let reads = 0;
      const counting = FileSystem.FileSystem.of({
        ...fs,
        readFile: (path) =>
          Effect.suspend(() => {
            reads += 1;
            return fs.readFile(path);
          }),
      });
      const recording = yield* loadRecording(directory("fixture-site")).pipe(
        Effect.provideService(FileSystem.FileSystem, counting),
      );
      const hash = Arr.findFirst(recording.file.http, (entry) => entry.response_body !== null).pipe(
        (found) => (found._tag === "Some" ? (found.value.response_body?.sha256 ?? "") : ""),
      );
      const first = yield* recording.body(hash);
      const second = yield* recording.body(hash);
      expect(second).toBe(first);
      expect(reads).toBe(1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
