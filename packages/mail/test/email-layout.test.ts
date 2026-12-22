import { expect, it } from "@effect/vitest";
import { actionEmail, escapeHtml, type ActionEmail } from "../src/EmailLayout.ts";

const base: ActionEmail = {
  locale: "en",
  baseUrl: "https://isagentready.example",
  year: 2026,
  eyebrow: "Eyebrow",
  title: "Title",
  body: "Body",
  tone: "primary",
};

const report = {
  score: "85/100",
  grade: "Grade A",
  band: "success",
  results: { url: "https://isagentready.example/en/scan/site.example", label: "Results" },
  unsubscribe: {
    url: "https://isagentready.example/unsubscribe/token",
    label: "Unsubscribe",
    suffix: "from future e-mails",
  },
} as const;

it("escapes each character with a meaning in HTML text or attributes", () => {
  expect(escapeHtml(`<a href="x">Tom & 'Jerry'</a> é`)).toBe(
    "&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt; é",
  );
});

it("escapes each value that comes from a person or a site", () => {
  const html = actionEmail({
    ...base,
    eyebrow: "<x-eyebrow>",
    title: "<x-title>",
    body: "<x-body>",
    action: { url: 'https://site.example/?a=1&b="2"', label: "<x-label>" },
    preheader: "<x-preheader>",
  });
  for (const raw of ["<x-eyebrow>", "<x-title>", "<x-body>", "<x-label>", "<x-preheader>", '"2"']) {
    expect(html).not.toContain(raw);
  }
  for (const escaped of [
    "&lt;x-eyebrow&gt;",
    "&lt;x-title&gt;",
    "&lt;x-body&gt;",
    "&lt;x-label&gt;",
  ]) {
    expect(html).toContain(escaped);
  }
  expect(html).toContain('href="https://site.example/?a=1&amp;b=&quot;2&quot;"');
  expect(html).toContain("<title>&lt;x-preheader&gt;</title>");
});

it("adds a button and a fallback link only for an http or https action", () => {
  const button = 'class="email-action"';
  for (const url of ["https://site.example/a", "http://site.example/a", "HTTPS://site.example/a"]) {
    const html = actionEmail({ ...base, action: { url, label: "Open" } });
    expect(html).toContain(button);
    expect(html).toContain(`href="${url}" target="_blank"`);
    expect(html).toContain("If the button does not work, copy and paste this link:");
  }
  for (const url of [
    "javascript:alert(1)",
    "mailto:a@site.example",
    "//site.example/a",
    " https://a",
  ]) {
    const html = actionEmail({ ...base, action: { url, label: "Open" } });
    expect(html).not.toContain(button);
    expect(html).not.toContain(escapeHtml(url));
  }
  expect(actionEmail(base)).not.toContain(button);
  expect(actionEmail({ ...base, action: { url: "javascript:alert(1)", label: "Open" } })).toBe(
    actionEmail(base),
  );
  expect(
    actionEmail({ ...base, locale: "nl", action: { url: "https://a.example", label: "Open" } }),
  ).toContain("Werkt de knop niet? Kopieer en plak dan deze link:");
});

it("shows the report score in the color of the tone, gray for a neutral band, and the links", () => {
  const html = actionEmail({ ...base, tone: "success", report });
  expect(html).toContain('data-score-band="success"');
  expect(html).toContain("border-left:4px solid #167D64;");
  expect(html).toContain('font-size:42px;color:#167D64;">85/100</p>');
  expect(html).toContain(">Grade A</p>");
  expect(html).toContain(
    '<a href="https://isagentready.example/en/scan/site.example" style="color:#0F766E;">Results &rarr;</a>',
  );
  expect(html).toContain(
    '<a href="https://isagentready.example/unsubscribe/token">Unsubscribe</a> from future e-mails',
  );
  expect(html).not.toContain(base.body);
  // The tone gives the color. Only a neutral band changes it to gray.
  const danger = actionEmail({ ...base, tone: "danger", report });
  expect(danger).toContain("border-left:4px solid #B13A2A;");
  expect(danger).toContain('data-score-band="success"');
  const neutral = actionEmail({ ...base, tone: "success", report: { ...report, band: "neutral" } });
  expect(neutral).toContain("border-left:4px solid #475569;");
  expect(neutral).toContain('font-size:42px;color:#475569;">85/100</p>');
  const plain = actionEmail(base);
  // Without an action and a report, the body paragraph is the last content of the card.
  expect(plain).toMatch(/Body\n<\/p>\n\s*<\/td>/);
  expect(plain).not.toContain("data-score-band");
  expect(plain).not.toContain("Unsubscribe");
});

it("fills the shell from the locale, the tone, the year and the base URL", () => {
  const html = actionEmail({ ...base, locale: "nl", tone: "danger" });
  expect(html).toMatch(/^<!DOCTYPE html>\n<html lang="nl"/);
  expect(html).toContain('data-email-tone="danger"');
  expect(html).toContain("color:#B13A2A;");
  expect(html).toContain('<img src="https://isagentready.example/favicon-96x96.png"');
  expect(html).toContain("&copy; 2026 IsAgentReady.com");
  expect(html).toContain("<title>Title</title>");
  expect(html).toContain('color:transparent;">Title</div>');
});
