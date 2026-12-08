import { describe, expect, it } from "vite-plus/test";
import { renderToString } from "react-dom/server";
import { ReportLinkFailure } from "../src/pages/report-link.tsx";
import { reportLinkDocument } from "../src/server/report-link-document.tsx";
import { DOWNLOAD_TOKEN_HEADER, ogImageResponse, reportDownload } from "../src/server/rendering.ts";

/** A service binding that records the request and answers with a fixed response. */
const fakeApi = (answer: () => Response) => {
  const seen: Array<Request> = [];
  return {
    seen,
    api: {
      fetch: (request: Request): Promise<Response> => {
        seen.push(request);
        return Promise.resolve(answer());
      },
    },
  };
};

const pdf = (): Response =>
  new Response("%PDF-1.7", { status: 200, headers: { "content-type": "application/pdf" } });

describe("reportDownload", () => {
  it("passes the PDF of a valid token on and keeps the token out of the URL", async () => {
    const { api, seen } = fakeApi(pdf);
    const request = new Request("https://isagentready.com/nl/reports/r1.x.1.y", {
      headers: { cookie: "secret=1", "cf-connecting-ip": "192.0.2.1" },
    });
    const result = await reportDownload(api, request, "r1.x.1.y");
    expect(result.kind).toBe("pdf");
    expect(result.kind === "pdf" ? await result.response.text() : "").toBe("%PDF-1.7");
    // Workers Logs and traces store the URL of each request, so the token goes in a header.
    expect(seen[0]?.url).toBe("https://api.internal/internal/reports/download");
    expect(seen[0]?.headers.get(DOWNLOAD_TOKEN_HEADER)).toBe("r1.x.1.y");
    expect(seen[0]?.headers.get("cookie")).toBeNull();
    expect(seen[0]?.headers.get("cf-connecting-ip")).toBe("192.0.2.1");
  });

  it.each([
    [404, 404],
    [410, 410],
    [500, 503],
  ])("answers an API %i with a failure of status %i", async (status, expected) => {
    const { api } = fakeApi(() => Response.json({}, { status }));
    const result = await reportDownload(
      api,
      new Request("https://isagentready.com/nl/reports/<b>tok"),
      "<b>tok",
    );
    expect(result).toEqual({ kind: "failed", status: expected });
  });

  it("does not pass a 200 that is not a PDF on", async () => {
    const { api } = fakeApi(
      () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }),
    );
    const result = await reportDownload(
      api,
      new Request("https://isagentready.com/en/reports/t"),
      "t",
    );
    expect(result).toEqual({ kind: "failed", status: 503 });
  });
});

describe("the page of a report link that fails", () => {
  it("shows the message with a way back to the home page", () => {
    const html = renderToString(<ReportLinkFailure locale="nl" status={410} />);
    expect(html).not.toContain("<html");
    expect(html).toContain("<h1");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Ongeldige of verlopen downloadlink.");
    expect(html).toContain('href="/nl"');
    expect(html).toContain("ph-link-break");
    expect(html).not.toContain("opacity-30");
  });

  it("answers with its own styled document: the status, no token, no script", async () => {
    const response = reportLinkDocument("nl", 410);
    expect(response.status).toBe(410);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await response.text();
    // The unit test has no build, so the asset URL is empty here; the stack lane checks the real URL.
    expect(html).toContain('<link rel="stylesheet" href="');
    expect(html).toContain('<html lang="nl">');
    expect(html).toContain("<title>Ongeldige of verlopen downloadlink.</title>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("/reports/");
  });

  it("names a failure of the renderer as a temporary problem", () => {
    const html = renderToString(<ReportLinkFailure locale="en" status={503} />);
    expect(html).toContain("Could not load report. Please try again.");
  });
});

describe("ogImageResponse", () => {
  it("forwards the domain, the scan id and If-None-Match", async () => {
    const { api, seen } = fakeApi(() => new Response(null, { status: 304 }));
    const request = new Request("https://isagentready.com/og/scan/example.com?scan_id=abc&x=1", {
      headers: { "if-none-match": '"og-abc"' },
    });
    const response = await ogImageResponse(api, request, "example.com");
    expect(response.status).toBe(304);
    expect(seen[0]?.url).toBe("https://api.internal/og/scan/example.com?scan_id=abc");
    expect(seen[0]?.headers.get("if-none-match")).toBe('"og-abc"');
  });

  it("forwards the site of the card", async () => {
    const { api, seen } = fakeApi(() => new Response(null, { status: 304 }));
    const request = new Request(
      "https://webmcpaudit.com/og/scan/example.com?scan_id=abc&site=webmcpaudit",
    );
    await ogImageResponse(api, request, "example.com");
    expect(seen[0]?.url).toBe(
      "https://api.internal/og/scan/example.com?scan_id=abc&site=webmcpaudit",
    );
  });
});
