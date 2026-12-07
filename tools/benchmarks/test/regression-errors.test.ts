/** Review: the text that an operator sees when D1 rejects a request. */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { describe, expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { runCommand } from "../src/Commands.ts";
import { d1HttpLayer } from "../src/D1Http.ts";

const rejecting = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json(
          {
            success: false,
            errors: [{ code: 10000, message: "Authentication error" }],
            result: null,
          },
          { status: 401 },
        ),
      ),
    ),
  ),
);

const layer = Benchmarks.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      d1HttpLayer({
        accountId: "acc",
        databaseId: "db",
        apiToken: Redacted.make("s3cret-token"),
      }).pipe(Layer.provide(rejecting)),
      SecureRandom.layerWebCrypto,
    ),
  ),
);

describe("regression: a rejected D1 request", () => {
  it.effect("prints the message of D1, not only the error tag", () =>
    Effect.gen(function* () {
      const line = yield* Effect.match(runCommand(["publish", "--version", "v", "--confirm"]), {
        onFailure: (error) => error.message,
        onSuccess: (text) => text,
      });
      expect(line).not.toContain("s3cret-token");
      // Observed: "benchmark publication failed: @isagentready/db/DatabaseError"
      expect(line).toContain("Authentication error");
    }).pipe(Effect.provide(layer)),
  );
});
