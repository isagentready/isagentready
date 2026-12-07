/**
 * The API Worker of a stage that blocks search indexing marks each response, because a link
 * can bring a JSON document into a search index. Production sends no such header.
 */
import { describe, expect, it } from "@effect/vitest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { indexedResponse } from "../src/http/frame/indexed.ts";

describe("indexedResponse", () => {
  it("marks a response on a stage that blocks indexing", () => {
    const response = indexedResponse("block")(HttpServerResponse.jsonUnsafe({ ok: true }));
    expect(response.headers["x-robots-tag"]).toBe("noindex, nofollow");
  });

  it("keeps a response of production as it is", () => {
    const original = HttpServerResponse.jsonUnsafe({ ok: true });
    const response = indexedResponse("allow")(original);
    expect(response).toBe(original);
    expect(response.headers["x-robots-tag"]).toBeUndefined();
  });

  it("keeps a WebSocket upgrade as it is", () => {
    const upgrade = HttpServerResponse.empty({ status: 101 });
    expect(indexedResponse("block")(upgrade)).toBe(upgrade);
  });

  it("keeps an X-Robots-Tag that a route already sets", () => {
    const own = HttpServerResponse.empty({ headers: { "x-robots-tag": "noindex" } });
    expect(indexedResponse("block")(own).headers["x-robots-tag"]).toBe("noindex");
  });
});
