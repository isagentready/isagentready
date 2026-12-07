/**
 * The Workers Routes of the web Worker: only the production stage gets them (cutover runbook,
 * gap 1). A route on a preview stage would take the production traffic.
 */
import { describe, expect, it } from "vite-plus/test";
import { hostRedirect } from "../src/shell/redirects.ts";
import { sites } from "../src/shell/site.ts";
import { REDIRECT_ZONES, SITE_ZONES, zoneRoutes } from "../src/shell/zone-routes.ts";

describe("zoneRoutes", () => {
  it("gives the production stage the apex and the www host of both sites and of the nl zone", () => {
    expect(zoneRoutes("production")).toEqual([
      { pattern: "isagentready.com/*", zoneName: "isagentready.com" },
      { pattern: "www.isagentready.com/*", zoneName: "isagentready.com" },
      { pattern: "webmcpaudit.com/*", zoneName: "webmcpaudit.com" },
      { pattern: "www.webmcpaudit.com/*", zoneName: "webmcpaudit.com" },
      { pattern: "isagentready.nl/*", zoneName: "isagentready.nl" },
      { pattern: "www.isagentready.nl/*", zoneName: "isagentready.nl" },
    ]);
  });

  it("gives each other stage no route", () => {
    for (const stage of ["preview", "development", "", undefined, null, "Production", "prd"]) {
      expect(zoneRoutes(stage)).toEqual([]);
    }
  });

  it("covers each site that the Worker serves", () => {
    expect([...SITE_ZONES].sort()).toEqual(
      Object.values(sites)
        .map((site) => site.host)
        .sort(),
    );
  });

  it("routes only zones whose hosts the Worker redirects to the main site", () => {
    for (const zone of REDIRECT_ZONES) {
      expect(hostRedirect(new URL(`https://${zone}/en/about?x=1`))?.location).toBe(
        "https://isagentready.com/en/about?x=1",
      );
    }
  });
});
