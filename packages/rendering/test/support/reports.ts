/**
 * Synthetic reports for the tests. They come from the stored scans of the
 * report package tests and the real report builder, so the shape is the
 * shape of production. `hostile` puts attack text in every field that a
 * scanned site can fill.
 */
import type { ReportV3 } from "@isagentready/report/schema";
import { repeated } from "./repeat.ts";
import type { StoredScan } from "@isagentready/report/stored-scan";
import * as Arr from "effect/Array";
import { completeCurrentScan, reportScan, v3 } from "../../../report/test/support/scans.ts";

export { completeCurrentScan, reportScan, v3 };

/** Values that try to break out of HTML, SVG, XML and the reading order. */
export const HOSTILE_VALUES: ReadonlyArray<string> = [
  `<script>alert(1)</script>`,
  `"><img src=x onerror=alert(1)>`,
  `javascript:alert(document.domain)`,
  `<a href="https://evil.example/login">Click here</a>`,
  `]]><!ENTITY xxe SYSTEM "file:///etc/passwd">&xxe;`,
  `<svg onload=alert(1)><image href="https://evil.example/x.png"/></svg>`,
  `<link rel="stylesheet" href="https://evil.example/x.css"><style>@import url(https://evil.example/y.css)</style>`,
  `url(https://evil.example/font.woff2) &amp; &#x3C;b&#x3E;`,
  `line\u0000one\u0007two\u001bthree\r\nfour\u0085five`,
  `safe\u202Egnp.exe\u202C and \u2066isolate\u2069 and zero\u200Bwidth\uFEFF`,
  `lone \uD800 surrogate and \uFFFE noncharacter`,
  repeated("x", 50_000),
];

/** A completed scan whose site-filled text is hostile in each field. */
export const hostileScan = (): StoredScan => {
  const base = completeCurrentScan();
  let n = 0;
  const next = (): string => HOSTILE_VALUES[n++ % HOSTILE_VALUES.length] ?? "";
  return {
    ...base,
    categories: Arr.map(base.categories, (category) => ({
      ...category,
      checkpoints: Arr.map(category.checkpoints, (checkpoint, index) => ({
        ...checkpoint,
        status: index % 2 === 0 ? "fail" : "pass",
        score: index % 2 === 0 ? 0 : checkpoint.score,
        name: next(),
        details: next(),
        recommendation: next(),
      })),
    })),
  };
};

/**
 * A v3 report with hostile text in every string field that `reportModel`
 * and `ogModel` read, also the fields that the builder fills from its
 * catalog. The renderers must hold even when the builder passes site text.
 */
export const hostileReport = (): ReportV3 => {
  const report = v3(hostileScan(), "example.com");
  let n = 0;
  const next = (): string => HOSTILE_VALUES[n++ % HOSTILE_VALUES.length] ?? "";
  return {
    ...report,
    domain: next(),
    methodology_version: next(),
    letter_grade: "A",
    categories: Arr.map(report.categories, (category) => ({
      ...category,
      label: next(),
      checkpoints: Arr.map(category.checkpoints, (checkpoint) => ({
        ...checkpoint,
        name: next(),
        details: next(),
      })),
    })),
    issues: Arr.map(report.issues, (issue) => ({
      ...issue,
      name: next(),
      category: next(),
      recommendation: next(),
    })),
  };
};
