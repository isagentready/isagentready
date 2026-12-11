/** The guard of the internal endpoints: the shared secret of the web Worker. */
import { describe, expect, it } from "@effect/vitest";
import * as Redacted from "effect/Redacted";
import { routePath } from "../src/http/frame/routePath.ts";
import { internalAllowed } from "../src/http/frame/internal.ts";

const secret = Redacted.make("a-shared-secret-of-the-lane");

describe("the internal guard", () => {
  it("lets a public path through and an internal path only with the secret", () => {
    expect(internalAllowed("/api/v1/scan/example.com", undefined, secret)).toBe(true);
    expect(internalAllowed("/internal/web/site-audits/offer", undefined, secret)).toBe(false);
    expect(internalAllowed("/internal/tools/robots", "wrong", secret)).toBe(false);
    expect(internalAllowed("/internal/tools/robots", "a-shared-secret-of-the-lane", secret)).toBe(
      true,
    );
    expect(internalAllowed("/internal", undefined, secret)).toBe(false);
  });

  it("requires the web Worker secret for rankings and compare data", () => {
    for (const path of ["/pages/en/rankings", "/pages/nl/compare"]) {
      expect(internalAllowed(path, undefined, secret)).toBe(false);
      expect(internalAllowed(path, Redacted.value(secret), secret)).toBe(true);
    }
  });

  it("refuses every internal request without a configured secret, also an empty header", () => {
    expect(internalAllowed("/internal/web/site-audits/offer", "", null)).toBe(false);
    expect(internalAllowed("/internal/web/site-audits/offer", "", Redacted.make(""))).toBe(false);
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
    ).toBe("/api/v1/monitoring/sites/foo%2fbar/outcome-imports/search-console");
  });

  it("keeps %25 escapes intact in routePath to match FindMyWay", () => {
    expect(routePath("/api/v1/scan/x%25y")).toBe("/api/v1/scan/x%25y");
    expect(routePath("/%2569nternal/web/site-audits/offer")).toBe(
      "/%2569nternal/web/site-audits/offer",
    );
    expect(routePath("/api/v1/scan/x%2525y")).toBe("/api/v1/scan/x%2525y");
    expect(routePath("/api/v1/scan/x%25%61y")).toBe("/api/v1/scan/x%25ay");
    expect(routePath("/api/v1/scan/x%25%ZZ")).toBe("/api/v1/scan/x%25%zz");
    expect(routePath("/api/v1/scan/x%25y;v=1")).toBe("/api/v1/scan/x%25y");
    expect(routePath("/api/v1/scan/x%252F")).toBe("/api/v1/scan/x%252f");
  });
});
