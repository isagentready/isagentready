/** The guard of the internal endpoints: the shared secret of the web Worker. */
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { routePath } from "../src/http/frame/routePath.ts";
import { internalAllowed } from "../src/http/frame/internal.ts";

const secret = Redacted.make("a-shared-secret-of-the-lane");

describe("the internal guard", () => {
  it("lets a public path through and an internal path only with the secret", () => {
    expect(internalAllowed(Option.some("/api/v1/scan/example.com"), undefined, secret)).toBe(true);
    expect(internalAllowed(Option.some("/internal/web/site-audits/offer"), undefined, secret)).toBe(
      false,
    );
    expect(internalAllowed(Option.some("/internal/tools/robots"), "wrong", secret)).toBe(false);
    expect(
      internalAllowed(Option.some("/internal/tools/robots"), "a-shared-secret-of-the-lane", secret),
    ).toBe(true);
    expect(internalAllowed(Option.some("/internal"), undefined, secret)).toBe(false);
  });

  it("requires the web Worker secret for rankings and compare data", () => {
    for (const path of ["/pages/en/rankings", "/pages/nl/compare"]) {
      expect(internalAllowed(Option.some(path), undefined, secret)).toBe(false);
      expect(internalAllowed(Option.some(path), Redacted.value(secret), secret)).toBe(true);
    }
  });

  it("refuses every internal request without a configured secret, also an empty header", () => {
    expect(internalAllowed(Option.some("/internal/web/site-audits/offer"), "", null)).toBe(false);
    expect(
      internalAllowed(Option.some("/internal/web/site-audits/offer"), "", Redacted.make("")),
    ).toBe(false);
  });

  it("lets unroutable paths through so the router answers 404", () => {
    expect(internalAllowed(Option.none(), undefined, secret)).toBe(true);
    expect(
      internalAllowed(routePath("/internal/web/site-audits/offer/%ZZ"), undefined, secret),
    ).toBe(true);
  });

  it("guards the path that the router matches, not the raw path", () => {
    for (const raw of [
      "/%69nternal/web/site-audits/offer",
      "/%69nternal/web/leads/verify;%ZZ",
      "/%69nternal/web/leads/unsubscribe;%ZZ",
      "//internal/tools/robots",
      "/INTERNAL/web/site-audits/offer",
      "/Internal/tools/robots",
      "/internal;x/web/site-audits/offer",
      "/internalx",
    ]) {
      expect(internalAllowed(routePath(raw), undefined, secret)).toBe(false);
    }
    expect(
      routePath("/%61pi/v1/monitoring/sites/foo%2Fbar/outcome-imports/search-console;%ZZ"),
    ).toEqual(Option.some("/api/v1/monitoring/sites/foo%2fbar/outcome-imports/search-console"));
  });

  it("keeps %25 escapes intact and returns None on malformed escapes to match FindMyWay", () => {
    expect(routePath("/api/v1/scan/x%25y")).toEqual(Option.some("/api/v1/scan/x%25y"));
    expect(routePath("/%2569nternal/web/site-audits/offer")).toEqual(
      Option.some("/%2569nternal/web/site-audits/offer"),
    );
    expect(routePath("/api/v1/scan/x%2525y")).toEqual(Option.some("/api/v1/scan/x%2525y"));
    expect(routePath("/api/v1/scan/x%25%61y")).toEqual(Option.some("/api/v1/scan/x%25ay"));
    expect(routePath("/api/v1/scan/x%25y;v=1")).toEqual(Option.some("/api/v1/scan/x%25y"));
    expect(routePath("/api/v1/scan/x%252F")).toEqual(Option.some("/api/v1/scan/x%252f"));
    expect(routePath("/api/v1/scan/x%ZZ")).toEqual(Option.none());
    expect(routePath("/api/v1/scan/x%25%ZZ")).toEqual(Option.none());
    expect(routePath("/api/v1/scan/%FF")).toEqual(Option.none());
  });
});
