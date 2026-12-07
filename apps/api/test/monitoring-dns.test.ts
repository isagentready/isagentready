import { describe, expect, it } from "@effect/vitest";
import { DnsResolver, txtValues } from "@isagentready/monitoring/DnsOwnership";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { dnsOverHttpsLayer, quotePlainTxt } from "../src/monitoring/dns.ts";

const NAME = "_isagentready.example.com";

type Reply = { readonly status: number; readonly body: string } | "hang";

/** A client that answers each provider host with its own reply. */
const client = (replies: Readonly<Record<string, Reply>>, seen: Array<string> = []) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      seen.push(request.url);
      const host = new URL(request.url).hostname;
      const reply = replies[host] ?? { status: 500, body: "" };
      return reply === "hang"
        ? Effect.never
        : Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(reply.body, { status: reply.status })),
          );
    }),
  );

const encodeOption = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeJson = (value: unknown): string => Option.getOrElse(encodeOption(value), () => "");

const answerBody = (name: string, data: ReadonlyArray<string>) => ({
  status: 200,
  body: encodeJson({
    Status: 0,
    Answer: Arr.map(data, (value) => ({ name, type: 16, data: value })),
  }),
});

const cloudflare = (...data: ReadonlyArray<string>) => answerBody(NAME, data);

const google = (...data: ReadonlyArray<string>) => answerBody(`${NAME}.`, data);

const lookup = (replies: Readonly<Record<string, Reply>>, seen?: Array<string>) =>
  Effect.flatMap(Effect.service(DnsResolver), (resolver) => resolver.lookupTxt(NAME)).pipe(
    Effect.provide(dnsOverHttpsLayer.pipe(Layer.provide(client(replies, seen)))),
  );

describe("DNS over HTTPS with two providers", () => {
  it.effect("asks both providers and gives the agreed answer", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      const answer = yield* lookup(
        {
          "cloudflare-dns.com": cloudflare('"proof-a"', '"v=1" "two"'),
          "dns.google": google("v=1two", "proof-a"),
        },
        seen,
      );
      expect(txtValues(NAME, answer)).toEqual({ ok: true, values: ["proof-a", "v=1two"] });
      expect(Arr.sort(seen, Order.String)).toEqual([
        `https://cloudflare-dns.com/dns-query?name=${NAME}&type=TXT`,
        `https://dns.google/resolve?name=${NAME}&type=TXT`,
      ]);
    }),
  );

  it.effect("refuses an answer when the providers disagree", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        lookup({ "cloudflare-dns.com": cloudflare('"proof-a"'), "dns.google": google("proof-b") }),
      );
      expect(error.reason).toBe("resolver_disagreement");
      const missing = yield* Effect.flip(
        lookup({ "cloudflare-dns.com": cloudflare('"proof-a"'), "dns.google": google() }),
      );
      expect(missing.reason).toBe("resolver_disagreement");
    }),
  );

  it.effect("refuses an answer with a different rcode", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        lookup({
          "cloudflare-dns.com": { status: 200, body: encodeJson({ Status: 3 }) },
          "dns.google": google(),
        }),
      );
      expect(error.reason).toBe("resolver_disagreement");
    }),
  );

  it.effect("fails when one provider fails, sends a large body or an unknown body", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(
        lookup({
          "cloudflare-dns.com": { status: 503, body: cloudflare('"a"').body },
          "dns.google": google("a"),
        }),
      );
      expect(failed.reason).toBe("resolver_failure");
      const large = yield* Effect.flip(
        lookup({
          "cloudflare-dns.com": { status: 200, body: Str.repeat(70_000)(" ") },
          "dns.google": google("a"),
        }),
      );
      expect(large.reason).toBe("resolver_failure");
      const unknown = yield* Effect.flip(
        lookup({
          "cloudflare-dns.com": cloudflare('"a"'),
          "dns.google": { status: 200, body: "{}" },
        }),
      );
      expect(unknown.reason).toBe("resolver_failure");
    }),
  );

  it.effect("fails with a timeout when a provider does not answer", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.flip(lookup({ "cloudflare-dns.com": cloudflare('"a"'), "dns.google": "hang" })),
      );
      yield* TestClock.adjust(3_001);
      expect((yield* Fiber.join(fiber)).reason).toBe("timeout");
    }),
  );

  it.effect("refuses a query name outside the DNS limits before any request", () =>
    Effect.gen(function* () {
      for (const name of [
        "",
        "a\r\nb.example.com",
        "a b.example.com",
        `${Str.repeat(64)("a")}.example.com`,
        Arr.join(Arr.replicate("abcdefghi", 26), "."),
        "a..example.com",
        "a/b.example.com",
      ]) {
        const seen: Array<string> = [];
        const error = yield* Effect.flip(
          Effect.flatMap(Effect.service(DnsResolver), (resolver) => resolver.lookupTxt(name)).pipe(
            Effect.provide(
              dnsOverHttpsLayer.pipe(
                Layer.provide(
                  client(
                    { "cloudflare-dns.com": cloudflare('"a"'), "dns.google": google("a") },
                    seen,
                  ),
                ),
              ),
            ),
          ),
        );
        expect([name, error.reason, seen.length]).toEqual([name, "resolver_failure", 0]);
      }
    }),
  );

  it("quotes plain text in chunks of 255 bytes with escapes", () => {
    expect(quotePlainTxt('a"b\\c')).toBe('"a\\"b\\\\c"');
    expect(quotePlainTxt("é")).toBe('"\\195\\169"');
    expect(quotePlainTxt("")).toBe('""');
    expect(quotePlainTxt(Str.repeat(256)("x"))).toBe(`"${Str.repeat(255)("x")}" "x"`);
  });
});
