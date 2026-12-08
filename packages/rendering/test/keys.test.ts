import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { isPdf, isPng, isUuid, ogObjectKey, reportObjectKey, sha256Hex } from "../src/keys.ts";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("keys", () => {
  it("keeps the Elixir key of a report: the request date and the request id", () => {
    expect(
      reportObjectKey("0b5b3b9e-6c1f-4c53-9a43-2f7d6b1d8a10", Date.UTC(2026, 7, 24, 23, 59)),
    ).toBe("reports/2026-08-24/0b5b3b9e-6c1f-4c53-9a43-2f7d6b1d8a10.pdf");
  });

  it("names one OG object per scan and card version", () => {
    expect(ogObjectKey("0b5b3b9e-6c1f-4c53-9a43-2f7d6b1d8a10", 3)).toBe(
      "og/scan/0b5b3b9e-6c1f-4c53-9a43-2f7d6b1d8a10/v3.png",
    );
  });

  it("names a separate OG object for the card of WebMCP Audit", () => {
    expect(ogObjectKey("0b5b3b9e-6c1f-4c53-9a43-2f7d6b1d8a10", 3, "webmcpaudit")).toBe(
      "og/scan/0b5b3b9e-6c1f-4c53-9a43-2f7d6b1d8a10/v3-webmcpaudit.png",
    );
  });

  it("checks the magic bytes", () => {
    expect(isPdf(bytes("%PDF-1.7"))).toBe(true);
    expect(isPdf(bytes("<html>"))).toBe(false);
    expect(isPng(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe(true);
    expect(isPng(Uint8Array.of(0x89, 0x50))).toBe(false);
  });

  it("accepts only lower-case UUIDs", () => {
    expect(isUuid("0b5b3b9e-6c1f-4c53-9a43-2f7d6b1d8a10")).toBe(true);
    expect(isUuid("0B5B3B9E-6C1F-4C53-9A43-2F7D6B1D8A10")).toBe(false);
    expect(isUuid("../etc/passwd")).toBe(false);
  });

  it.effect("hashes with SHA-256", () =>
    Effect.gen(function* () {
      expect(yield* sha256Hex(bytes("abc"))).toBe(
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      );
    }),
  );
});
