/**
 * The prompt of a page report for a coding assistant. It has the form and
 * the data blocks of the prompt of a site report (`../prompt.ts`).
 *
 * A visitor writes the path of the page. The instruction text thus does not
 * hold it: the URL is in the report data, and each command names it as
 * `PAGE_URL`.
 */
import * as Arr from "effect/Array";
import { buildPrompt } from "../prompt.ts";
import type { VerifyTexts } from "../routes.ts";
import type { Fields } from "../values.ts";
import type { PageReport } from "./page-report.ts";
import { replaced, shellQuoted } from "./texts.ts";

const intro =
  "Improve the AI agent readiness findings of the one scanned page in the report data below. " +
  "In a command, replace PAGE_URL with the page_url of the report data.";

/** The URL of the page ends at a quote in each command. */
const withoutUrl = (text: string, url: string): string => {
  const own = shellQuoted(url);
  return replaced(replaced(text, `${own}'`, "PAGE_URL'"), `${own}"`, 'PAGE_URL"');
};

const verifyOf = (verify: VerifyTexts, url: string): VerifyTexts => ({
  command: verify.command === null ? null : withoutUrl(verify.command, url),
  expect: verify.expect,
  rescan: withoutUrl(verify.rescan, url),
});

/** The one entry of a failed gate: the blocker as its evidence, the remedy as its recommendation. */
const gateIssue = (gate: NonNullable<PageReport["access_gate"]>, url: string): Fields => ({
  id: gate.checkpoint.checkpoint_id,
  checkpoint_id: gate.checkpoint.checkpoint_id,
  name: gate.checkpoint.name,
  priority: "high",
  evidence: gate.blocker.message.text,
  recommendation: gate.remedy.message.text,
  references: gate.checkpoint.references,
  fix: gate.checkpoint.fix,
  verify: verifyOf(gate.checkpoint.verify, url),
});

/** The implementation brief for the issues of a page, or for its failed access gate. */
export const buildPagePrompt = (report: PageReport): string => {
  const { access_gate, issues, target } = report;
  return buildPrompt(
    {
      domain: target.domain,
      report_url: report.report_url,
      methodology_version: report.methodology_version,
      issues:
        access_gate === null
          ? Arr.map(issues, (issue) => ({
              ...issue,
              id: issue.checkpoint_id,
              verify: verifyOf(issue.verify, target.url),
            }))
          : [gateIssue(access_gate, target.url)],
    },
    "all",
    { intro, data: { page_url: target.url } },
  );
};
