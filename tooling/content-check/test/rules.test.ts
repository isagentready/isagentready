import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { isBinaryPath, scanContent, scanContentLine } from "../src/rules.ts";

// The test builds each forbidden value from parts, so that this file passes the rules itself.
const opReference = Arr.join(["op:", "//vault/item/FIELD"], "");
const numberedHost = Arr.join(["api.acme", "-42.workers.dev"], "");
const personalAddress = Arr.join(["person", "@private.org"], "");

const checksOf = (path: string, content: string): ReadonlyArray<string> =>
  Arr.map(scanContent(path, content), (finding) => finding.check);

describe("scanContent", () => {
  it("finds a 1Password secret reference", () => {
    expect(checksOf("docs/ops.md", `op read '${opReference}'`)).toEqual(["op-reference"]);
  });

  it("finds a numbered workers.dev host and allows a named one", () => {
    expect(checksOf("docs/note.md", `https://${numberedHost}/health`)).toEqual([
      "workers-subdomain",
    ]);
    expect(checksOf("docs/note.md", "https://api.example.workers.dev/health")).toEqual([]);
  });

  it("finds a personal e-mail address and allows role and example addresses", () => {
    expect(checksOf("apps/web/src/config.ts", `email = "${personalAddress}"`)).toEqual(["email"]);
    expect(
      checksOf(
        "SECURITY.md",
        "Mail security@isagentready.com, owner@mail.example or someone@example.com.",
      ),
    ).toEqual([]);
  });

  it("finds an address whose domain starts with numeric labels", () => {
    const numericDomainAddress = Arr.join(["name", "@12.34.org"], "");
    expect(checksOf("docs/note.md", `Contact ${numericDomainAddress}`)).toEqual(["email"]);
    // A package version has no letter TLD, so it is no address.
    expect(checksOf("docs/note.md", "Install pkg@1.2.3.")).toEqual([]);
  });

  it("allows a package file name with a full version and a .patch or .tgz suffix", () => {
    expect(checksOf("docs/note.md", "See patches/alchemy@2.0.0-beta.87.patch.")).toEqual([]);
    // A version-shaped host of a real domain is no package file: the address stays a finding.
    expect(
      checksOf("docs/note.md", `Mail ${Arr.join(["team", "@1.2.3-api.corp.com"], "")}`),
    ).toEqual(["email"]);
    expect(checksOf("docs/note.md", "Download pkg@1.2.3.tgz")).toEqual([]);
    // Two numeric labels are not a version: the address stays a finding.
    expect(checksOf("docs/note.md", `Mail ${Arr.join(["x", "@1.2.org"], "")}`)).toEqual(["email"]);
  });

  it("names no part of a rejected address in the finding", () => {
    const [finding] = scanContent("docs/note.md", `Mail ${personalAddress}`);
    expect(finding?.detail).toBe("line 1, column 6: non-role e-mail address");
  });

  it("allows a test-only address only in a test path", () => {
    expect(checksOf("apps/api/test/mail.test.ts", 'to: "a@b.co"')).toEqual([]);
    expect(checksOf("apps/api/src/mail.ts", 'to: "a@b.co"')).toEqual(["email"]);
  });

  it("gives the line number of each finding", () => {
    const findings = scanContent("docs/note.md", `first line\n${opReference}`);
    expect(findings[0]?.detail).toMatch(/^line 2:/u);
  });
});

describe("scanContentLine", () => {
  it("gives each rule of one line a finding with the given line number", () => {
    const findings = scanContentLine(
      "docs/note.md",
      `${opReference} https://${numberedHost} ${personalAddress}`,
      7,
    );
    expect(Arr.map(findings, (finding) => finding.check)).toEqual([
      "workers-subdomain",
      "op-reference",
      "email",
    ]);
    expect(Arr.every(findings, (finding) => Str.startsWith("line 7")(finding.detail))).toBe(true);
  });
});

describe("isBinaryPath", () => {
  it("skips fonts and images and scans text", () => {
    expect(isBinaryPath("apps/web/public/logo.PNG")).toBe(true);
    expect(isBinaryPath("packages/rendering/fonts/archivo.woff2")).toBe(true);
    expect(isBinaryPath("docs/README.md")).toBe(false);
  });
});
