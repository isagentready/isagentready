import { describe, expect, it } from "vite-plus/test";
import { apiObservability, websiteObservability } from "../src/config/observability.ts";

describe("the Workers Observability settings", () => {
  it("remove the query string from the request URL in logs and traces", () => {
    expect(apiObservability.redactQueryString).toBe(true);
    expect(websiteObservability.redactQueryString).toBe(true);
  });

  it("keep no invocation log and no trace of the Website, whose URLs hold tokens", () => {
    expect(websiteObservability.logs?.invocationLogs).toBe(false);
    expect(websiteObservability.traces?.enabled).toBe(false);
  });

  it("enable Workers Issues on both Workers", () => {
    expect(apiObservability.issues?.enabled).toBe(true);
    expect(websiteObservability.issues?.enabled).toBe(true);
  });
});
