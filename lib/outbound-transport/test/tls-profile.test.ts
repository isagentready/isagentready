/**
 * A runtime that does not know a pinned TLS setting. OpenSSL then refuses
 * the `SecureContext`. The client must fail the connect with a typed TLS
 * error, not die, so the scan reports a TLS error and the runner does not
 * restart.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { vi } from "vite-plus/test";
import { HttpClientError, TlsReason } from "../src/HttpClient.ts";
import { makeNodeHttpClient } from "../src/node/NodeHttpClient.ts";
import { selfSignedCertificate } from "./support/servers.ts";

vi.mock("../src/TlsProfile.ts", (importOriginal) =>
  importOriginal<typeof import("../src/TlsProfile.ts")>().then((original) => ({
    ...original,
    signatureAlgorithms: [...original.signatureAlgorithms, "no_such_algorithm"],
  })),
);

const certificate = await selfSignedCertificate("profile.test");

const open = (client: ReturnType<typeof makeNodeHttpClient>) =>
  client.open({
    scheme: "https",
    address: "127.0.0.1",
    family: "inet",
    port: 9,
    hostname: "profile.test",
    connectTimeoutMillis: 500,
    method: "GET",
    path: "/",
    headers: [],
    body: null,
    exchange: { request: 0, attempt: 0 },
  });

describe("an unsupported TLS profile", () => {
  it.effect.each([
    ["the default trust store", () => makeNodeHttpClient()],
    [
      "a custom trust store",
      () => makeNodeHttpClient({ certificateAuthorities: [certificate.cert] }),
    ],
  ] as const)("fails the connect with a TLS error for %s", ([_name, make]) =>
    Effect.map(Effect.exit(open(make())), (exit) =>
      expect(exit).toEqual(
        Exit.fail(
          new HttpClientError({
            stage: "connect",
            reason: new TlsReason({ detail: "ERR_TLS_PROFILE_UNSUPPORTED" }),
          }),
        ),
      ),
    ),
  );
});
