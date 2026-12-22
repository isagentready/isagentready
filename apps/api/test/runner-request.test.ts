/** The request to the scan runner container, as this version and an older version read it. */
import { describe, expect, it } from "@effect/vitest";
import { ScanRequest } from "@isagentready/scan-runner/protocol";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { containerRequest } from "../src/scans/runnerRequest.ts";

const request = { scanId: "scan-1", methodologyVersion: "2027-01", deadlineMs: 1_000 };

/** The request fields of a container before page scans. */
const OlderRequest = Schema.Struct(Struct.omit(ScanRequest.fields, ["pageUrl"]));

describe("the request to the container", () => {
  it("gives the URL of a site scan as it is", () => {
    expect(containerRequest({ ...request, url: "https://example.com", kind: "site" })).toEqual({
      scanId: "scan-1",
      methodologyVersion: "2027-01",
      url: "https://example.com",
    });
  });

  it("gives an older container the root of the website, never the path of the page", () => {
    const url = "http://docs.example.com:8080/share/token-7f3a//https://a.example";
    const sent = containerRequest({ ...request, url, kind: "page" });
    expect(sent.pageUrl).toBe(url);
    expect(Result.getOrThrow(Schema.decodeResult(OlderRequest)(sent))).toEqual({
      scanId: "scan-1",
      methodologyVersion: "2027-01",
      url: "http://docs.example.com:8080/",
    });
  });
});
