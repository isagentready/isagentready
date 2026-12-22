/** Port of `test/isagentready/scanning/public_report/contract_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import {
  arSpecVersion,
  catalogVersions,
  changelog,
} from "@isagentready/scanner/checkpoint-catalog";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { definitionVersion } from "../src/contract.ts";
import { renderMarkdown } from "../src/markdown.ts";
import { domainPattern, fillVerify, validateDomain } from "../src/routes.ts";
import {
  ChangelogDocument,
  CheckpointDefinition,
  MethodologyDocument,
  ReportV3,
  ScoringDocument,
} from "../src/schema.ts";
import type { StoredScan } from "../src/stored-scan.ts";
import { jsonText } from "../src/text.ts";
import { builder, catalog } from "./support/builder.ts";
import { category, checkpoint, checkpointOf, contractScan, v3 } from "./support/scans.ts";

const unsafeDomains = [
  "x.com; rm -rf ~ #",
  "x.com`id`",
  "$(id).example.com",
  "x.com | sh",
  "x.com\n",
  "https://example.com",
  "example.com:8080",
  "example.com/path",
  "-x.example.com",
  "example-.com",
  "localhost",
  "",
  "a..com",
  `${Str.repeat(64)("a")}.com`,
  `${Str.repeat(26)("abcdefghi.")}com`,
];

const wire = (value: unknown): unknown =>
  Result.getOrThrow(Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(jsonText(value)));

const validates = (report: unknown): boolean =>
  Result.isSuccess(
    Schema.decodeUnknownResult(ReportV3)(wire(report), { onExcessProperty: "error" }),
  );

const withCheckpoints = (
  scan: StoredScan,
  extra: ReadonlyArray<ReturnType<typeof checkpoint>>,
): StoredScan => ({
  ...scan,
  categories: Arr.map(scan.categories, (entry) => ({
    ...entry,
    checkpoints: [...entry.checkpoints, ...extra],
  })),
});

const snapshotted = (scan: StoredScan): StoredScan => ({
  ...scan,
  public_snapshot: wire(Result.getOrThrow(builder.snapshotBundle(scan, "example.com"))),
});

describe("build v3 checkpoint contract", () => {
  it("applies informational documentation in the current method and keeps the historical scope", () => {
    for (const [version, applicable] of [
      ["2026-10-22", false],
      ["2026-10-30", true],
    ] as const) {
      const checkpoints = Arr.map(
        catalog.list({ version, category: "agent_protocols" }),
        (definition) =>
          definition.legacy_id === "4.30"
            ? checkpoint({
                checkpoint_id: "4.30",
                status: "pass",
                score: 10,
                max_score: 10,
                details: "Readable documentation was observed.",
              })
            : checkpoint({ checkpoint_id: definition.legacy_id, name: definition.name }),
      );
      const scan = contractScan({
        methodology_version: version,
        categories: [
          category({
            category: "agent_protocols",
            score: 10,
            max_score: 10,
            weight: 15,
            checkpoints,
          }),
        ],
      });
      expect(checkpointOf(v3(scan), "4.30").applicable).toBe(applicable);
    }
  });

  it("reads AR-READ-06 from the general discovery observation only", () => {
    for (const [status, discovery] of [
      ["pass", "fail"],
      ["fail", "pass"],
      ["pass", null],
    ] as const) {
      const links =
        discovery === null
          ? null
          : {
              status: discovery,
              advertised_urls: ["https://example.com/llms.txt"],
              verified_urls: discovery === "pass" ? ["https://example.com/llms.txt"] : [],
            };
      const scan = snapshotted(
        withCheckpoints(contractScan(), [
          checkpoint({
            checkpoint_id: "1.9",
            name: "Link headers",
            status,
            max_score: 10,
            observed: { discovery_links: links },
          }),
          checkpoint({
            checkpoint_id: "1.4",
            name: "llms.txt",
            status: "pass",
            score: 15,
            max_score: 15,
          }),
        ]),
      );
      const report = Result.getOrThrow(builder.buildV3(scan, "example.com"));
      const practice = Arr.findFirst(
        report.ar_assessment?.practices ?? [],
        (entry) => entry.id === "AR-READ-06",
      );
      expect(practice).toMatchObject({
        value: {
          verification_status: "not_verified",
          checks: [
            {
              checkpoint_id: "ia.link-headers",
              status: discovery ?? "unverified",
              evidence_basis: "discovery_links",
            },
          ],
        },
      });
    }
  });

  it("leaves answers, stage prerequisites and Act applicability unverified when checks pass", () => {
    const base = contractScan();
    const scan = contractScan({
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: Arr.map(entry.checkpoints, (row) => ({
          ...row,
          status: "pass" as const,
          score: row.max_score,
        })),
      })),
    });
    const assessment = v3(scan).ar_assessment;
    expect(assessment).toMatchObject({
      conformance: "not_verified",
      stage_order: ["find", "read", "act"],
      act_applicability: "unknown",
    });
    const find = Arr.findFirst(assessment?.practices ?? [], (entry) => entry.id === "AR-FIND-01");
    expect(find).toMatchObject({ value: { failed_checkpoint_ids: [] } });
    expect(
      find._tag === "Some" &&
        Arr.some(
          find.value.checks,
          (check) => check.checkpoint_id === "ia.robots-txt" && check.status === "pass",
        ),
    ).toBe(true);
    const read = Arr.findFirst(assessment?.practices ?? [], (entry) => entry.id === "AR-READ-01");
    expect(read).toMatchObject({
      value: { prerequisite_status: "not_verified", verification_status: "not_verified" },
    });
    expect(read._tag === "Some" && read.value.unverified_checkpoint_ids.length > 0).toBe(true);
    expect(read._tag === "Some" && Str.includes("expected answer")(read.value.limitations)).toBe(
      true,
    );
  });

  it("keeps a failed bonus MUST under a high historical grade without a conformance claim", () => {
    const scan = snapshotted({
      ...contractScan({ methodology_version: "2026-10-22", overall_score: 99, letter_grade: "A+" }),
      categories: [
        ...contractScan().categories,
        category({
          category: "agent_protocols",
          weight: 15,
          checkpoints: [
            checkpoint({
              checkpoint_id: "4.29",
              name: "Agent task access",
              status: "fail",
              max_score: 5,
              score_role: "bonus",
              details: "No usable task interface.",
            }),
          ],
        }),
      ],
    });
    const report = Result.getOrThrow(
      builder.buildV3(scan, "example.com", { checkpoints: "failing" }),
    );
    expect(report.letter_grade).toBe("A+");
    expect(report.ar_assessment).toMatchObject({
      conformance: "not_verified",
      act_applicability: "unknown",
      evidence_scope: "historical_scan",
    });
    const practice = Arr.findFirst(
      report.ar_assessment?.practices ?? [],
      (entry) => entry.id === "AR-ACT-10",
    );
    expect(practice).toMatchObject({
      value: {
        strength: "MUST",
        failed_checkpoint_ids: ["ia.agent-task-access"],
        verification_status: "not_verified",
      },
    });
    expect(renderMarkdown(report)).toContain("AgentReady conformance is not verified");
    expect(validates(report)).toBe(true);
  });

  it("keeps the legacy id and adds the stable contract fields", () => {
    const robots = checkpointOf(v3(contractScan()), "1.1");
    expect(robots).toMatchObject({
      id: "1.1",
      name: "robots.txt",
      checkpoint_id: "ia.robots-txt",
      legacy_id: "1.1",
      ar_practice_ids: ["AR-FIND-01"],
      ar_mapping: "full",
      stage: "find",
      strength: "MUST",
      methodology_version: "2026-08-24",
      lifecycle: { retired: null },
    });
    expect(robots.detail_url).toContain("/en/methodology/checkpoints/ia.robots-txt");
    expect(robots.fix?.steps[0]).toMatchObject({ order: 1 });
    expect(Arr.every(robots.fix?.steps ?? [], (step) => "code_example" in step)).toBe(true);
  });

  it("fills the domain into the verify command and the rescan command", () => {
    const robots = checkpointOf(v3(contractScan()), "1.1");
    expect(robots.verify?.command).toBe("curl -sf https://example.com/robots.txt");
    expect(robots.verify?.rescan).toBe(
      "isagentready results example.com --checkpoint ia.robots-txt",
    );
  });

  it("uses only the host of the report domain, and keeps the placeholders for a bad host", () => {
    expect(checkpointOf(v3(contractScan(), "example.com/`id`"), "1.1").verify?.command).toBe(
      "curl -sf https://example.com/robots.txt",
    );
    const bad = checkpointOf(v3(contractScan(), "x.com; rm -rf ~ #"), "1.1");
    expect(bad.verify?.command).toBe("curl -sf https://{domain}/robots.txt");
    expect(bad.verify?.rescan).not.toContain("rm -rf");
  });

  it("gives a failure for fail and partial and null for pass", () => {
    const report = v3(contractScan());
    expect(checkpointOf(report, "1.1").failure).toEqual({
      reason_code: "unspecified",
      message: "No robots.txt file was found.",
      observed: {},
      expected: expect.anything(),
    });
    expect(checkpointOf(report, "1.3").failure).toBeNull();
  });

  it("reads the reason code and the observed values from the stored checkpoint", () => {
    const base = contractScan();
    const scan = contractScan({
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: Arr.map(entry.checkpoints, (row) =>
          row.checkpoint_id === "1.1"
            ? { ...row, reason_code: "robots_missing", observed: { http_status: 404 } }
            : row,
        ),
      })),
    });
    expect(checkpointOf(v3(scan), "1.1").failure).toMatchObject({
      reason_code: "robots_missing",
      observed: { http_status: 404 },
    });
  });

  it("gives a scan under 2027-01 the texts of its own rules, in the same shape", () => {
    const gateOf = (methodology_version: string) => {
      const scan = withCheckpoints(contractScan({ methodology_version }), [
        checkpoint({ checkpoint_id: "1.8", name: "Bots", status: "fail", details: "Blocked." }),
      ]);
      const report = Result.getOrThrow(
        builder.buildV3(scan, "example.com", { includeContract: true }),
      );
      expect(validates(report)).toBe(true);
      return checkpointOf(report, "1.8");
    };
    const next = gateOf("2027-01");
    const old = gateOf("2026-10-30");
    expect(old.verify?.command).toContain("GPTBot/1.0");
    expect(next.verify?.command).toContain("IsAgentReady/1.0");
    expect(next.contract?.verify.command).toBe(next.verify?.command);
    expect(old.failure?.expected).toBe("HTTP 2xx for the home page");
    expect(next.failure?.expected).toBe(
      "HTTP 2xx with the content of the home page, not a bot challenge",
    );
    const keysOf = (value: object): ReadonlyArray<string> => Rec.keys({ ...value });
    const shape = (gate: typeof next) => [keysOf(gate), keysOf(gate.contract ?? {})];
    expect(shape(next)).toEqual(shape(old));
    expect([next.status, next.score]).toEqual([old.status, old.score]);
  });

  it("leaves a diagnostic checkpoint without contract fields", () => {
    const scan = withCheckpoints(contractScan(), [
      checkpoint({
        checkpoint_id: "1.error",
        name: "Discovery checker error",
        status: "fail",
        max_score: 1,
        details: "The discovery checker did not complete.",
        score_role: "informational",
        surface_applicability: ["website"],
      }),
    ]);
    const report = v3(scan);
    expect(validates(report)).toBe(true);
    const diagnostic = checkpointOf(report, "1.error");
    expect(diagnostic).not.toHaveProperty("checkpoint_id");
    expect(diagnostic.status).toBe("fail");
  });

  it("adds the contract fields to the issues", () => {
    const issue = Arr.findFirst(v3(contractScan()).issues, (entry) => entry.id === "1.1");
    expect(issue).toMatchObject({
      value: {
        checkpoint_id: "ia.robots-txt",
        ar_practice_ids: ["AR-FIND-01"],
        stage: "find",
        strength: "MUST",
        verify: { command: "curl -sf https://example.com/robots.txt" },
      },
    });
    expect(issue._tag === "Some" && (issue.value.fix?.steps.length ?? 0) > 0).toBe(true);
  });

  it("adds the stage summary, the spec alignment and the contract version", () => {
    const report = v3(contractScan());
    expect(report.schema_version).toBe("3");
    expect(report.contract_version).toBe("3.2");
    expect(report.stage_summary?.find).toEqual({ pass: 1, partial: 0, fail: 1, skip: 0 });
    expect(report.stage_summary?.read).toEqual({ pass: 0, partial: 0, fail: 0, skip: 0 });
    expect(report.spec_alignment).toMatchObject({
      agentready_spec: arSpecVersion(),
      methodology_version: "2026-08-24",
      methodology_url: "/api/v2/methodology/2026-08-24",
    });
  });

  it("uses the current catalog version for an unknown methodology label", () => {
    const report = v3(contractScan({ methodology_version: "2025-01-01" }));
    expect(definitionVersion("2025-01-01")).toBe(methodologyVersion);
    expect(report.ar_assessment).toMatchObject({
      evidence_scope: "historical_scan",
      methodology_version: "2025-01-01",
    });
    expect(checkpointOf(report, "1.1").methodology_version).toBe(methodologyVersion);
  });

  it("keeps only fail and partial checkpoints for checkpoints: failing", () => {
    const report = v3(contractScan(), "example.com", { checkpoints: "failing" });
    const statuses = Arr.flatMap(report.categories, (entry) =>
      Arr.map(entry.checkpoints, (row) => row.status),
    );
    expect(statuses.length).toBeGreaterThan(0);
    expect(Arr.every(statuses, (status) => status === "fail" || status === "partial")).toBe(true);
    expect(Arr.some(report.issues, (issue) => issue.id === "1.1")).toBe(true);
  });

  it("adds the full result without translations for include_contract", () => {
    const contract = checkpointOf(
      v3(contractScan(), "example.com", { includeContract: true }),
      "1.1",
    ).contract;
    expect(contract).toMatchObject({
      id: "ia.robots-txt",
      status: "fail",
      verify: { command: "curl -sf https://example.com/robots.txt" },
    });
    expect(contract?.why).toBeDefined();
    expect(contract).not.toHaveProperty("i18n");
    expect(checkpointOf(v3(contractScan()), "1.1")).not.toHaveProperty("contract");
  });

  it("gives a stored snapshot report the same contract fields as a fresh build", () => {
    const scan = contractScan();
    const persisted = snapshotted(scan);
    const view = (report: ReturnType<typeof v3>) =>
      Arr.flatMap(report.categories, (entry) =>
        Arr.map(entry.checkpoints, (row) => [
          row.checkpoint_id,
          row.legacy_id,
          row.stage,
          row.strength,
          row.fix,
          row.verify,
          row.failure,
          row.lifecycle,
        ]),
      );
    expect(view(Result.getOrThrow(builder.buildV3(persisted, "example.com")))).toEqual(
      view(v3(scan)),
    );
    expect(Str.includes("checkpoint_id")(jsonText(persisted.public_snapshot))).toBe(false);
  });

  it("validates every variant against the v3 output schema", () => {
    for (const options of [
      {},
      { checkpoints: "failing" as const },
      { includeContract: true },
      { locale: "nl" as const },
    ]) {
      expect(validates(v3(contractScan(), "example.com", options))).toBe(true);
    }
  });
});

describe("fill verify", () => {
  it("fills the domain and origin placeholders and keeps a null command", () => {
    expect(
      fillVerify(
        {
          command: "curl -sf {origin}/x | jq -e '.a' # {domain}",
          expect: null,
          rescan: "r {domain}",
        },
        "example.com",
      ),
    ).toEqual({
      command: "curl -sf https://example.com/x | jq -e '.a' # example.com",
      expect: null,
      rescan: "r example.com",
    });
    expect(fillVerify({ command: null, expect: null, rescan: "r {domain}" }, "a.test")).toEqual({
      command: null,
      expect: null,
      rescan: "r a.test",
    });
    expect(fillVerify({ command: "curl {domain}", expect: null, rescan: "" }, null)).toEqual({
      command: "curl {domain}",
      expect: null,
      rescan: "",
    });
  });

  it("keeps the placeholders for a domain that is not a bare hostname", () => {
    const verify = { command: "curl -sf {origin}/robots.txt", expect: null, rescan: "r {domain}" };
    for (const domain of unsafeDomains) {
      expect(fillVerify(verify, domain)).toEqual(verify);
    }
  });
});

describe("validate domain", () => {
  it("accepts bare hostnames and returns them in lower case", () => {
    expect(validateDomain("Example.COM")).toBe("example.com");
    expect(validateDomain("a-b.c.example.co.uk")).toBe("a-b.c.example.co.uk");
    expect(validateDomain("xn--bcher-kva.example")).toBe("xn--bcher-kva.example");
  });

  it("refuses shell metacharacters, schemes, ports, paths and bad labels", () => {
    for (const domain of [...unsafeDomains, null, 42]) {
      expect(validateDomain(domain)).toBeNull();
    }
  });

  it("refuses the same values with the published pattern", () => {
    const pattern = new RegExp(domainPattern);
    expect(pattern.test("example.com")).toBe(true);
    for (const domain of Arr.filter(unsafeDomains, (domain) => !Str.endsWith("\n")(domain))) {
      expect(pattern.test(domain)).toBe(false);
    }
  });
});

describe("contract schemas match the catalog output", () => {
  const strictly = { onExcessProperty: "error" } as const;
  const decodes = <S extends Schema.Top & { readonly DecodingServices: never }>(
    schema: S,
    value: unknown,
  ): boolean => Result.isSuccess(Schema.decodeUnknownResult(schema)(wire(value), strictly));

  it("validates every definition of every version", () => {
    for (const version of catalogVersions) {
      for (const definition of catalog.list({ version, includeRetired: true })) {
        expect(decodes(CheckpointDefinition, definition), `${definition.id} at ${version}`).toBe(
          true,
        );
      }
    }
  });

  it("validates the methodology, scoring and changelog documents", () => {
    for (const version of catalogVersions) {
      expect(decodes(MethodologyDocument, Result.getOrThrow(catalog.methodology(version)))).toBe(
        true,
      );
      expect(decodes(ScoringDocument, Result.getOrThrow(catalog.scoring(version)))).toBe(true);
    }
    expect(
      decodes(ChangelogDocument, { current_version: methodologyVersion, versions: changelog() }),
    ).toBe(true);
  });
});
