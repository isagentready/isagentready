import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { IsAgentReadyApi } from "../src/http/Api.ts";
import { replyResponse, toolCaller } from "../src/http/handlers/toolHandlers.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

describe("toolCaller", () => {
  it("reads the address of Cloudflare and accepts only a UUID as the session", () => {
    const session = "0b6f2c1e-6a1d-4c3e-9f7a-2b1c3d4e5f60";
    const address = { "cf-connecting-ip": "203.0.113.5" };
    expect(toolCaller({ ...address, "x-tool-session-token": session })).toEqual({
      clientIp: "203.0.113.5",
      sessionId: session,
    });
    // The platform does not redact this name, so the API Worker does not read it.
    expect(toolCaller({ ...address, "x-tool-session": session })).toEqual({
      clientIp: "203.0.113.5",
      sessionId: null,
    });
    expect(toolCaller({ "x-tool-session-token": "tools:203.0.113.5" })).toEqual({
      clientIp: "unknown",
      sessionId: null,
    });
  });
});

describe("replyResponse", () => {
  it("gives the status of each failure and a retry time where it applies", () => {
    expect(replyResponse({ _tag: "Completed", result: 1 }).status).toBe(200);
    const limited = replyResponse({
      _tag: "Failed",
      failure: { _tag: "ToolRateLimited", retryAfterSeconds: 120 },
    });
    expect([limited.status, limited.headers["retry-after"]]).toEqual([429, "120"]);
    const busy = replyResponse({ _tag: "Failed", failure: { _tag: "ToolsBusy" } });
    expect([busy.status, busy.headers["retry-after"]]).toEqual([503, "60"]);
    const invalid = replyResponse({ _tag: "Failed", failure: { _tag: "InvalidTarget" } });
    expect([invalid.status, invalid.headers["retry-after"]]).toEqual([422, undefined]);
  });
});

describe("the OpenAPI document", () => {
  it("does not list the internal tool endpoints", () => {
    const paths = Rec.keys(OpenApi.fromApi(IsAgentReadyApi).paths);
    expect(Arr.some(paths, Str.startsWith("/internal/"))).toBe(false);
    expect(paths).toContain("/api/v1/scan");
  });
});

describe("the tool endpoints through the frame", () => {
  const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const open = yield* Ref.make(true);
      return yield* body.pipe(Effect.provide(services(recorder, open)));
    });
  const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
    Layer.mergeAll(
      testServices(recorder),
      memoryRequestQuota(new Map()),
      burstLimit(open),
      faviconDoubles(),
    );
  const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
  const post = (path: string, payload: unknown, headers: Record<string, string> = {}) =>
    Effect.flatMap(Effect.orDie(encode(payload)), (body) =>
      serve(
        new Request(`https://api.example/internal/tools/${path}`, {
          method: "POST",
          body,
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "cf-connecting-ip": "198.51.100.30",
            ...headers,
          },
        }),
      ),
    );
  const json = (response: Response) => Effect.promise((): Promise<unknown> => response.json());

  it.effect("decodes the parsed body, runs the tool and answers with a reply", () =>
    run(
      Effect.gen(function* () {
        const fetched = yield* post("robots-txt-tester/fetch", { url: "example.com", path: "/a" });
        expect(fetched.status).toBe(200);
        expect(yield* json(fetched)).toMatchObject({
          _tag: "Completed",
          result: { path: "example.com" },
        });
        const pasted = yield* post("structured-data-validator/paste", { body: "" });
        expect([pasted.status, yield* json(pasted)]).toEqual([
          422,
          { _tag: "Failed", failure: { _tag: "EmptyInput" } },
        ]);
      }),
    ),
  );

  it.effect("refuses a body that is not a payload, and a body over the limit of the frame", () =>
    run(
      Effect.gen(function* () {
        expect((yield* post("llms-txt-generator/draft", { url: 1 })).status).toBe(400);
        const large = yield* post("robots-txt-tester/paste", {
          body: Str.repeat("a", 1_000_001),
          path: null,
        });
        expect(large.status).toBe(413);
      }),
    ),
  );

  it.effect("B3: a paste and an invalid target pass a closed burst limit, as in Phoenix", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const closed = yield* Ref.make(false);
      const layer = services(recorder, closed);
      const pasted = yield* post("robots-txt-tester/paste", {
        body: "User-agent: *\nAllow: /",
        path: null,
      }).pipe(Effect.provide(layer));
      expect(pasted.status).toBe(200);
      const invalid = yield* post("robots-txt-tester/fetch", { url: "localhost", path: null }).pipe(
        Effect.provide(layer),
      );
      expect([invalid.status, yield* json(invalid)]).toEqual([
        422,
        { _tag: "Failed", failure: { _tag: "InvalidTarget" } },
      ]);
    }),
  );

  it.effect("answers 429 when the burst limit refuses a fetch", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const closed = yield* Ref.make(false);
      const response = yield* post("robots-txt-tester/fetch", {
        url: "example.com",
        path: null,
      }).pipe(Effect.provide(services(recorder, closed)));
      expect([response.status, response.headers.get("retry-after")]).toEqual([429, "60"]);
    }),
  );
});
