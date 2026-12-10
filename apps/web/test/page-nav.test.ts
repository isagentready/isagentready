import { describe, expect, it } from "vite-plus/test";
import { scanPath } from "../src/shell/page-nav.ts";

describe("scanPath", () => {
  it("names the domain that the scan API scans", () => {
    expect(scanPath("en", "example.com")).toBe("/en/scan/example.com");
    expect(scanPath("nl", " https://WWW.Example.com:8443/path?q=1 ")).toBe("/nl/scan/example.com");
    expect(scanPath("en", "//example.com/x")).toBe("/en/scan/example.com");
    // The scheme is never the site, also for a scheme that the scan API refuses.
    expect(scanPath("en", "ftp://example.com/x")).toBe("/en/scan/example.com");
  });

  it("keeps an internationalized name, as the scan API does", () => {
    expect(scanPath("en", "https://ΟΣ-1.gr")).toBe(`/en/scan/${encodeURIComponent("οσ-1.gr")}`);
    expect(scanPath("en", "bücher.example")).toBe(
      `/en/scan/${encodeURIComponent("bücher.example")}`,
    );
  });

  it("keeps the earlier route for an input that the scan API refuses", () => {
    expect(scanPath("en", "about:blank")).toBe("/en/scan");
    expect(scanPath("en", "mailto:help@example.org")).toBe("/en/scan");
    expect(scanPath("en", "http:/example.com")).toBe("/en/scan/example.com");
    expect(scanPath("en", "example.com:65536")).toBe("/en/scan");
    expect(scanPath("en", "https://[2001:db8::1]/")).toBe(
      `/en/scan/${encodeURIComponent("[2001:db8::1]")}`,
    );
  });

  it("gives the scan page for an input without a host", () => {
    expect(scanPath("en", "  ")).toBe("/en/scan");
    expect(scanPath("en", "https://")).toBe("/en/scan");
  });
});
