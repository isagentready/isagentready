/**
 * Port of `PublicReport.Markdown`: a deterministic Markdown rendering of a v3
 * report (`Accept: text/markdown` on the scan page).
 *
 * Every report value is data. The renderer escapes the Markdown tokens of
 * Elixir, and it also writes each control character, line break and
 * invisible format character of a value as a visible `\uXXXX` escape, so a
 * value from a scanned site cannot start a new line, a heading or a list item
 * (see "Deliberate differences" in docs/architecture/public-report.md).
 */
import { isHeadlineVersion } from "@isagentready/scanner/version-generation";
import { profileLabel, profiles as profileNames } from "@isagentready/scanner/methodology";
import { trim } from "@isagentready/scanner/elixir";
import { truncateBytes } from "@isagentready/scanner/text";
import * as Arr from "effect/Array";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { checkpointsOutside } from "./generation.ts";
import { longestBacktickRun, neutralizeControls, trimTrailing } from "./text.ts";
import { type Fields, fieldOf, isFields } from "./values.ts";

const markdownTokens = ["\\", "`", "*", "_", "[", "]", "(", ")", "#", "<", ">", "|"];
const maxReferenceTitleBytes = 240;
const maxReferenceUrlBytes = 2048;

/** `to_string/1` of a report value. */
const textOf = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return Arr.isArray(value) ? Arr.join(Arr.map(value, textOf), "") : "";
};

/** `escape/1`: `nil` gives `Not available`. */
export const escape = (value: unknown): string => {
  if (value === null || value === undefined) {
    return "Not available";
  }
  let escaped = textOf(value);
  for (const token of markdownTokens) {
    escaped = Str.replaceAll(token, `\\${token}`)(escaped);
  }
  return neutralizeControls(escaped);
};

/** `value/3`: the value of a key, or the default when the key is absent. */
const value = (map: unknown, key: string, fallback: unknown = null): unknown =>
  isFields(map) && Rec.has(map, key) ? (map[key] ?? null) : fallback;

/** `bounded_text/2`: trims, then keeps whole code points up to the byte limit. */
const boundedText = (input: unknown, maxBytes: number): string =>
  typeof input === "string" ? truncateBytes(trim(input), maxBytes) : "";

const isHeadlineReport = (report: Fields): boolean => {
  const version = value(report, "methodology_version");
  return typeof version === "string" && isHeadlineVersion(version);
};

const isInteger = (input: unknown): input is number =>
  typeof input === "number" && Number.isInteger(input);

const profileValue = (result: Fields): string => {
  const score = value(result, "score");
  const grade = value(result, "grade");
  const completeness = value(result, "completeness", "legacy_unknown");
  if (isInteger(score) && typeof grade === "string") {
    return `${score}/100 (methodology grade ${escape(grade)}, ${escape(completeness)})`;
  }
  if (completeness === "not_applicable") {
    return "Not applicable";
  }
  return completeness === "incomplete"
    ? "Score unavailable (incomplete evidence)"
    : "Score unavailable (legacy completeness unknown)";
};

const profilesSection = (report: Fields): string => {
  const stored = value(report, "profiles", {});
  const entries = Arr.flatMap(profileNames, (profile) => {
    const result = value(stored, profile);
    return isFields(result)
      ? [`- ${escape(profileLabel(profile))}: ${profileValue(result)}\n`]
      : [];
  });
  return entries.length === 0 ? "" : `## Purpose profiles\n\n${Arr.join(entries, "")}\n`;
};

const headlineValue = (report: Fields): string => {
  const score = value(report, "overall_score");
  const grade = value(report, "letter_grade");
  return isInteger(score) && typeof grade === "string"
    ? `${score}/100 (methodology grade ${escape(grade)})`
    : "Unavailable";
};

const timestamp = (input: unknown): string =>
  typeof input === "string" ? escape(input) : "Not available";

/**
 * A result path. Elixir writes it raw. The port escapes it as any other
 * value, because the domain in the path comes from the stored report.
 */
const pathText = (input: unknown): string => escape(input);

const metadata = (report: Fields): string => {
  const label =
    value(report, "methodology_version", "legacy") === "legacy"
      ? "Score"
      : "Measured stable-core coverage";
  return (
    `## General stable-core summary\n\n- Domain: ${escape(value(report, "domain"))}` +
    `\n- ${label}: ${headlineValue(report)}` +
    `\n- Completeness: ${escape(value(value(report, "score_context", {}), "completeness", "legacy_unknown"))}` +
    "\n- Interpretation: This static score is not a prediction of agent task success." +
    "\n- AgentReady conformance is not verified. Find, then Read, then Act require evidence beyond these technical checks. Act applicability and expected answers remain unknown." +
    `\n- Methodology: ${escape(value(report, "methodology_version", "legacy"))}` +
    `\n- Scanned at: ${timestamp(value(report, "scanned_at"))}` +
    `\n- Latest report: ${pathText(value(report, "report_url", ""))}` +
    `\n- Immutable snapshot: ${pathText(value(report, "snapshot_url", ""))}\n\n`
  );
};

const surfacesSection = (report: Fields): string => {
  const detected = value(value(report, "surfaces", {}), "detected", []);
  const entries =
    Arr.isArray(detected) && detected.length > 0
      ? Arr.join(
          Arr.map(detected, (surface) => `- ${escape(surface)}\n`),
          "",
        )
      : "- Not classified\n";
  return `## Applicable surfaces\n\n${entries}\n`;
};

const accessBlockers = (report: Fields): string => {
  const blockers = value(report, "access_blockers", []);
  if (!Arr.isArray(blockers) || blockers.length === 0) {
    return "";
  }
  const lines = Arr.map(
    blockers,
    (blocker) =>
      `- ${escape(value(blocker, "title", "Automated access is blocked"))} (${escape(value(blocker, "provider", "Unknown"))})\n`,
  );
  return `## Access blockers\n\n${Arr.join(lines, "")}\n`;
};

const arIds = (ids: unknown): string =>
  Arr.isArray(ids) && ids.length > 0 ? Arr.join(Arr.map(ids, escape), ", ") : "none";

/** `contract_labels/2`: the catalog labels of a checkpoint or an issue. */
const contractLabels = (checkpoint: unknown, separator: string): string => {
  const id = value(checkpoint, "checkpoint_id");
  if (typeof id !== "string") {
    return "";
  }
  return (
    `${separator}${escape(id)}` +
    `; stage ${escape(value(checkpoint, "stage", "unknown"))}` +
    `; strength ${escape(value(checkpoint, "strength") ?? "none")}` +
    `; strength source ${escape(value(checkpoint, "strength_source") ?? "unspecified")}` +
    `; AR ${arIds(value(checkpoint, "ar_practice_ids", []))}`
  );
};

const reference = (entry: unknown): string => {
  if (typeof entry === "string") {
    const text = boundedText(entry, maxReferenceUrlBytes);
    return text === "" ? "" : `\n- Reference: ${escape(text)}`;
  }
  if (isFields(entry)) {
    const url = boundedText(value(entry, "url", ""), maxReferenceUrlBytes);
    const title = boundedText(value(entry, "title", url), maxReferenceTitleBytes);
    return title === "" || url === "" ? "" : `\n- Reference: ${escape(title)} (${escape(url)})`;
  }
  return "";
};

const issue = (entry: unknown): string => {
  const labels = contractLabels(entry, "");
  const recommendation = value(entry, "recommendation");
  const references = value(entry, "references", []);
  return (
    `### ${escape(value(entry, "id", "unknown"))}: ${escape(value(entry, "name", "Unnamed issue"))}` +
    `\n\n- Priority: ${escape(value(entry, "priority", "unknown"))}` +
    `\n- Score role: ${escape(value(entry, "score_role", "core"))}` +
    (labels === "" ? "" : `\n- Checkpoint: ${labels}`) +
    `\n- Potential gain: ${textOf(value(entry, "potential_gain", 0))} points` +
    `\n- Evidence: ${escape(value(entry, "evidence", "Not available"))}` +
    (typeof recommendation === "string" && recommendation !== ""
      ? `\n- Recommendation: ${escape(recommendation)}`
      : "") +
    (Arr.isArray(references) ? Arr.join(Arr.map(references, reference), "") : "") +
    "\n"
  );
};

const issuesSection = (report: Fields): string => {
  const issues = value(report, "issues", []);
  const body =
    Arr.isArray(issues) && issues.length > 0
      ? Arr.join(Arr.map(issues, issue), "")
      : "No prioritized issues.\n";
  return `## Prioritized issues\n\n${body}\n`;
};

/** `code_block/3`: a fence longer than any backtick run in the code keeps it inert. */
const codeBlock = (code: unknown, language: unknown, indent: string): string => {
  if (typeof code !== "string" || code === "") {
    return "";
  }
  const fence = Str.repeat(Math.max(3, longestBacktickRun(code) + 1))("`");
  const info = typeof language === "string" ? Str.replaceAll(/[^a-z0-9-]/g, "")(language) : "";
  const lines = Arr.join(
    Arr.map(Str.split(code, "\n"), (line) => `${indent}${line}\n`),
    "",
  );
  return `\n${indent}${fence}${info}\n${lines}${indent}${fence}\n\n`;
};

const fixSteps = (fix: Fields): string => {
  const stored = value(fix, "steps", []);
  const steps = Arr.filter(
    Arr.isArray(stored) ? stored : stored === null ? [] : [stored],
    isFields,
  );
  return (
    `  - Fix: ${escape(value(fix, "summary", "Not available"))}\n` +
    Arr.join(
      Arr.map(
        steps,
        (step) =>
          `    ${textOf(value(step, "order", 1))}. ${escape(value(step, "action", ""))}\n` +
          codeBlock(value(step, "code_example"), value(step, "language"), "       "),
      ),
      "",
    )
  );
};

const verifyLines = (verify: Fields): string => {
  const command = value(verify, "command");
  const check =
    typeof command === "string" && command !== ""
      ? "  - Verify (read-only, run it only with consent):\n" +
        codeBlock(command, "sh", "    ") +
        `    Expect: ${escape(value(verify, "expect") ?? "Not available")}\n`
      : "  - Verify: no read-only shell check exists for this checkpoint.\n";
  const rescan = value(verify, "rescan");
  return typeof rescan === "string" && rescan !== ""
    ? `${check}  - Rescan:\n${codeBlock(rescan, "sh", "    ")}`
    : check;
};

const isFailing = (checkpoint: unknown): boolean => {
  const status = value(checkpoint, "status");
  return status === "fail" || status === "partial";
};

/** The fix and its check, for a failing checkpoint. */
export const checkpointFix = (checkpoint: unknown): string => {
  const fix = value(checkpoint, "fix");
  const verify = value(checkpoint, "verify");
  return isFailing(checkpoint) && isFields(fix) && isFields(verify)
    ? fixSteps(fix) + verifyLines(verify)
    : "";
};

const checkpointScoreContext = (checkpoint: unknown): string => {
  const points = `${textOf(value(checkpoint, "score", 0))}/${textOf(value(checkpoint, "max_score", 0))}`;
  switch (value(checkpoint, "score_role")) {
    case "bonus":
      return `bonus evidence, ${points}, does not affect stable-core score`;
    case "informational":
      return `informational evidence, ${points}, does not affect stable-core score`;
    case "core":
      return `core, ${points}`;
    default:
      return points;
  }
};

/** Tells whether a failed check of a category does not apply to the site. */
type IsOutside = (checkpoint: unknown) => boolean;

/**
 * In a category without evidence, `applicable` is `false` for each check and
 * says nothing about the site. The detected surfaces decide there. They are
 * unknown after a failed access gate, so the gate checks keep their fix. The
 * text of a report of an older methodology does not change.
 */
const outsideOf = (report: Fields, available: boolean): IsOutside => {
  if (!isHeadlineReport(report)) {
    return () => false;
  }
  if (available) {
    return (checkpoint) => value(checkpoint, "applicable") === false;
  }
  const detected = value(value(report, "surfaces", {}), "detected");
  if (!Arr.isArray(detected)) {
    return () => false;
  }
  const outside = checkpointsOutside(Arr.filter(detected, Predicate.isString));
  return (checkpoint) => {
    const id = value(checkpoint, "id");
    return (typeof id === "string" && outside.has(id)) || value(checkpoint, "max_score") === 0;
  };
};

/** One checkpoint. A failed check that does not apply has no fix. */
const checkpointLine =
  (isOutside: IsOutside) =>
  (checkpoint: unknown): string => {
    const applies = !(isFailing(checkpoint) && isOutside(checkpoint));
    const status = applies ? escape(value(checkpoint, "status", "unknown")) : "not applicable";
    return (
      `- ${escape(value(checkpoint, "id", "unknown"))} ${escape(value(checkpoint, "name", "Unnamed checkpoint"))}` +
      `: ${status} (${checkpointScoreContext(checkpoint)})` +
      `${contractLabels(checkpoint, "; ")}\n${applies ? checkpointFix(checkpoint) : ""}`
    );
  };

const categoryScore = (report: Fields, category: unknown, available: boolean): string => {
  const score = value(category, "score");
  const percentage = value(category, "percentage");
  if (available && isInteger(score) && isInteger(percentage)) {
    return `${score}/${textOf(value(category, "max_score", 0))} (${percentage}%)`;
  }
  // The headline of 2027-01 comes from other categories.
  return available && isHeadlineReport(report)
    ? "Not scored under this methodology"
    : "Unavailable (incomplete evidence)";
};

const categorySection = (report: Fields, category: unknown): string => {
  const available = value(category, "available", true) !== false;
  const checkpoints = value(category, "checkpoints", []);
  const list = Arr.isArray(checkpoints) ? checkpoints : [];
  const label = Arr.some(list, (checkpoint) => fieldOf(checkpoint, "score_role") !== null)
    ? "Core score"
    : "Score";
  return (
    `### ${escape(value(category, "label", value(category, "id", "Unknown category")))}` +
    `\n\n- ${label}: ${categoryScore(report, category, available)}\n` +
    Arr.join(Arr.map(list, checkpointLine(outsideOf(report, available))), "") +
    "\n"
  );
};

const categoriesSection = (report: Fields): string => {
  const categories = value(report, "categories", []);
  const body =
    Arr.isArray(categories) && categories.length > 0
      ? Arr.join(
          Arr.map(categories, (category) => categorySection(report, category)),
          "",
        )
      : "No category results.\n";
  return `## Category results\n\n${body}\n`;
};

/** `Markdown.render/1`: a canonical report as bounded, escaped Markdown. */
export const renderMarkdown = (report: Fields): string =>
  `${trimTrailing(
    Arr.join(
      [
        "# AI Agent Readiness Report\n\n",
        profilesSection(report),
        metadata(report),
        surfacesSection(report),
        accessBlockers(report),
        issuesSection(report),
        categoriesSection(report),
      ],
      "",
    ),
  )}\n`;
