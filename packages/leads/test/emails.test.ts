import { expect, it } from "@effect/vitest";
import { reportEmail, verificationEmail } from "../src/Emails.ts";

const context = {
  to: "reader@example.com",
  locale: "en",
  year: 2026,
  baseUrl: "https://reports.example",
} as const;
it("sends a localized verification action to the requested address", () => {
  const mail = verificationEmail(context, "example");
  expect(mail.to).toBe(context.to);
  expect(mail.from.address).toBe("hello@send.isagentready.com");
  expect(mail.subject).toBe("Verify your email - IsAgentReady.com");
  expect(mail.text).toContain("Hi,");
  expect(mail.text).toContain("24 hours");
  expect(mail.html).toContain('href="https://reports.example/en/verify/example"');
  expect(mail.html).toContain("ISAGENTREADY");
  expect(mail.html).toContain("24 hours");
  expect(mail.html).toContain('data-email-tone="primary"');
  expect(verificationEmail({ ...context, locale: "nl" }, "example").subject).not.toBe(mail.subject);
});
it("adds the one-click URL and reports only complete score evidence", () => {
  const report = {
    domain: "sample.example",
    score: 85,
    grade: "A",
    tone: "success",
    downloadPath: "/en/reports/example",
  } as const;
  const mail = reportEmail(context, report, "optout");
  expect(mail.subject).toContain("sample.example");
  expect(mail.text).toContain("\n\n");
  for (const link of [report.downloadPath, "/en/scan/sample.example", "/unsubscribe/optout"]) {
    expect(mail.text).toContain(context.baseUrl + link);
  }
  const incomplete = reportEmail(context, { ...report, grade: null, tone: "neutral" }, "optout");
  expect(incomplete.html).toContain('data-score-band="neutral"');
  expect(incomplete.html).toContain(">Score unavailable</p>");
  expect(incomplete.html).not.toContain("Methodology grade:");
  expect(incomplete.text).not.toContain("85/100");
  expect(mail.text).toContain("85/100");
  expect(mail.html).toContain("Methodology grade: A");
  expect(mail.html).toContain('href="https://reports.example/en/reports/example"');
  expect(mail.html).toContain('href="https://reports.example/en/scan/sample.example"');
  expect(mail.headers).toEqual({
    "List-Unsubscribe": "<https://reports.example/unsubscribe/optout>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  });
  expect(mail.html).toContain(">85/100</p>");
  for (const [sample, preheader] of [
    [mail, "Your report for sample.example is ready - Measured stable-core coverage: 85/100"],
    [incomplete, "Your report for sample.example is ready - Score unavailable"],
  ] as const) {
    expect(sample.html).toContain(`<title>${preheader}</title>`);
    expect(sample.html).toContain(`color:transparent;">${preheader}</div>`);
  }
  expect(incomplete.html).toMatch(
    /<p style="[^"]*">\s*<\/p>\s*<p style="[^"]*">Score unavailable<\/p>/,
  );
  for (const tone of ["success", "warning", "danger"] as const) {
    const sample = reportEmail(context, { ...report, tone }, "optout");
    expect(sample.html).toContain(`data-score-band="${tone}"`);
    expect(sample.html).toContain(`data-email-tone="${tone}"`);
  }
  const unscored = reportEmail(context, { ...report, score: null, tone: "neutral" }, "optout");
  expect(unscored.html).toContain('data-score-band="neutral"');
  expect(unscored.text).toContain("Score unavailable");
  expect(unscored.html).not.toContain("Methodology grade: A");
});
