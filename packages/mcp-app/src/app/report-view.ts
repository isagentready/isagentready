/** The Report screen in each of its states. */
import { add, el } from "../dom.ts";
import { formatDate, siteUrl } from "../format.ts";
import type { Category, Report } from "./report.ts";
import type { ReportScreen } from "./state.ts";
import {
  button,
  card,
  favicon,
  gradeTile,
  heading,
  icon,
  scoreText,
  siteLink,
  sitePage,
  type Ui,
} from "./ui.ts";

/** Short texts on one line. The style puts a dot between them, so each text needs its own element. */
const metaLine = (tag: "p" | "span", className: string, parts: ReadonlyArray<Element>): Element => {
  const line = el(tag, className);
  add(line, ...parts);
  return line;
};

const siteHeader = (ui: Ui, domain: string, meta: ReadonlyArray<string>): Element => {
  const header = el("header", "site-header");
  const title = el("div", "site-title");
  add(title, heading(domain));
  if (meta.length > 0) {
    const parts = meta.map((part) => el("span", "", part));
    add(title, metaLine("p", "meta", parts));
  }
  add(header, favicon(ui, domain), title);
  return header;
};

/** The score on the scale of the grade bands. The bands come from the report. */
const gradeScale = (bands: Report["bands"], score: number, grade: string): Element => {
  const scale = el("div", "scale");
  scale.setAttribute("aria-hidden", "true");
  bands.forEach((band, index) => {
    const isGrade = band.grade === grade;
    const segment = el("span", isGrade ? `band band-on band-${band.grade}` : "band", band.grade);
    segment.style.flexGrow = `${(bands[index + 1]?.from ?? 100) - band.from}`;
    add(scale, segment);
  });
  const pin = el("span", "pin");
  pin.style.left = `${score}%`;
  add(scale, pin);
  return scale;
};

const scoreCard = (ui: Ui, report: Report): Element => {
  const { score } = report;
  if (score === null) {
    return card("score-card", el("p", "muted", ui.t("scoreUnavailable")));
  }
  const row = el("div", "score-row");
  const value = el("p", "score");
  const number = el("span", "score-value", `${score.value}`);
  const max = el("span", "score-max", "/100");
  number.setAttribute("aria-hidden", "true");
  max.setAttribute("aria-hidden", "true");
  add(value, number, max, el("span", "sr-only", scoreText(ui, score)));
  add(row, value, gradeTile(score.grade));
  return report.bands.length === 0
    ? card("score-card", row)
    : card("score-card", row, gradeScale(report.bands, score.value, score.grade));
};

/** A row that opens. `summary` is a native control, so the keyboard works. */
const disclosure = (summary: Element, body: Element): Element => {
  const item = el("li");
  const details = el("details");
  add(details, summary, body);
  add(item, details);
  return item;
};

const issueSummary = (ui: Ui, issue: Report["issues"][number]): Element => {
  const summary = el("summary");
  const name = el("span", "row-name");
  const meta = [
    ...(issue.priority === null
      ? []
      : [el("span", `priority-${issue.priority}`, ui.t(issue.priority))]),
    ...(issue.category === null ? [] : [el("span", "", issue.category)]),
  ];
  add(name, el("span", "row-title", issue.name), metaLine("span", "row-meta", meta));
  add(summary, name);
  if (issue.impact !== null) {
    const impact = `${issue.impact}`;
    const gain = el("span", "gain", `+${impact}`);
    gain.setAttribute("aria-hidden", "true");
    add(summary, gain, el("span", "sr-only", ui.t("impact", { points: impact })));
  }
  add(summary, icon("chevron"));
  return summary;
};

const stepItem = (step: Report["issues"][number]["steps"][number]): Element => {
  const item = el("li", "", step.action);
  if (step.code !== null) {
    const code = el("pre", "", step.code);
    // The keyboard can scroll a long line only when the block takes the focus.
    code.tabIndex = 0;
    add(item, code);
  }
  return item;
};

const issueBody = (ui: Ui, issue: Report["issues"][number]): Element => {
  const body = el("div", "row-body");
  if (issue.evidence !== "") {
    add(body, el("h3", "", ui.t("evidence")), el("p", "", issue.evidence));
  }
  const steps = el("ol", "steps");
  add(steps, ...issue.steps.map(stepItem));
  const fix = [
    ...(issue.fix === "" ? [] : [el("p", "", issue.fix)]),
    ...(issue.steps.length === 0 ? [] : [steps]),
  ];
  if (fix.length > 0) {
    add(body, el("h3", "", ui.t("howToFix")), ...fix);
  }
  return body;
};

const issueRow = (ui: Ui, issue: Report["issues"][number]): Element =>
  disclosure(issueSummary(ui, issue), issueBody(ui, issue));

const issueCard = (ui: Ui, issues: Report["issues"]): Element => {
  const title = el("h2", "", ui.t("fixFirst"));
  if (issues.length === 0) {
    return card("fixes", title, el("p", "muted", ui.t("noIssues")));
  }
  const list = el("ol", "rows");
  add(list, ...issues.map((issue) => issueRow(ui, issue)));
  return card("fixes", title, list);
};

const STATUS_TEXT = {
  fail: "failed",
  partial: "partial",
  not_measured: "notMeasured",
  pass: "passed",
  skip: "skipped",
} as const;

const checkpointItem = (ui: Ui, checkpoint: Category["checkpoints"][number]): Element => {
  const { status, points } = checkpoint;
  const item = el("li", `check check-${status}`);
  const mark = el("span", "mark");
  add(mark, icon(status));
  const name = el("div", "check-name");
  add(name, el("span", "", checkpoint.name));
  if (points !== null) {
    // Without points, the text in their place tells the state.
    add(name, el("span", "sr-only", `, ${ui.t(STATUS_TEXT[status])}`));
  }
  if ((status === "fail" || status === "partial") && checkpoint.details !== "") {
    add(name, el("p", "check-details", checkpoint.details));
  }
  add(item, mark, name);
  add(
    item,
    points === null
      ? el(
          "span",
          "check-points",
          ui.t(status === "not_measured" ? "notMeasured" : "notApplicable"),
        )
      : el("span", "check-points", `${points.score}/${points.max}`),
  );
  return item;
};

/** The state of a category in words. The report has no number of checks, so the view gives none. */
const categorySummary = (ui: Ui, category: Category): ReadonlyArray<string> => {
  if (category.state !== "scored") {
    return [ui.t(category.state === "not_applicable" ? "notApplicable" : "unavailable")];
  }
  const statuses = category.checkpoints.map(({ status }) => status);
  const parts = [
    ...(statuses.includes("fail") || statuses.includes("partial") ? [ui.t("toImprove")] : []),
    ...(statuses.includes("not_measured") ? [ui.t("someNotMeasured")] : []),
  ];
  return parts.length === 0 ? [ui.t("allPassed")] : parts;
};

const categoryRow = (ui: Ui, category: Category): Element => {
  const summary = el("summary", `cat cat-${category.id}`);
  const name = el("span", "row-name");
  add(name, el("span", "row-title", category.label));
  if (category.percentage !== null) {
    const bar = el("span", "bar");
    bar.setAttribute("aria-hidden", "true");
    const fill = el("span");
    fill.style.width = `${category.percentage}%`;
    add(bar, fill);
    add(name, bar);
  }
  add(
    name,
    metaLine(
      "span",
      "row-meta",
      categorySummary(ui, category).map((part) => el("span", "", part)),
    ),
  );
  add(summary, name);
  if (category.percentage !== null) {
    add(summary, el("span", "percentage", `${category.percentage}%`));
  }
  add(summary, icon("chevron"));
  const list = el("ul", "checks");
  add(list, ...category.checkpoints.map((checkpoint) => checkpointItem(ui, checkpoint)));
  return disclosure(summary, list);
};

const categoryCard = (ui: Ui, categories: ReadonlyArray<Category>): Element => {
  const list = el("ul", "rows");
  add(list, ...categories.map((category) => categoryRow(ui, category)));
  return card("categories", el("h2", "", ui.t("categories")), list);
};

const notice = (title: string, ...lines: ReadonlyArray<Element>): Element =>
  card("notice", el("h2", "", title), ...lines);

const notMeasurable = (ui: Ui, report: Report): Element =>
  notice(
    ui.t("notMeasurable"),
    ...(report.blocker === "" ? [] : [el("p", "", report.blocker)]),
    ...(report.remedy === "" ? [] : [el("h3", "", ui.t("howToFix")), el("p", "", report.remedy)]),
  );

const reportParts = (ui: Ui, report: Report): ReadonlyArray<Element> => {
  if (report.outcome === "not_measurable") {
    return [notMeasurable(ui, report)];
  }
  const isScored = report.outcome === "scored";
  return [
    ...(!report.isCurrentContract ? [notice(ui.t("older"), el("p", "", ui.t("olderBody")))] : []),
    isScored
      ? scoreCard(ui, report)
      : notice(ui.t("incomplete"), el("p", "", ui.t("incompleteBody"))),
    ...(isScored || report.issues.length > 0 ? [issueCard(ui, report.issues)] : []),
    ...(report.categories.length > 0 ? [categoryCard(ui, report.categories)] : []),
  ];
};

const reportBody = (ui: Ui, report: Report): ReadonlyArray<Element> => {
  const date = formatDate(ui.language, report.scannedAt);
  const meta = [
    ...(date === null ? [] : [ui.t("scanned", { time: date })]),
    ...(report.methodology === null ? [] : [ui.t("methodology", { version: report.methodology })]),
  ];
  const url = siteUrl(ui.base, report.path) ?? sitePage(ui, report.domain);
  return [
    siteHeader(ui, report.domain, meta),
    ...reportParts(ui, report),
    siteLink(ui, url, ui.t("fullReport"), "button"),
  ];
};

const skeleton = (ui: Ui): ReadonlyArray<Element> => {
  const status = el("p", "sr-only", ui.t("reading"));
  const block = (name: string): Element => {
    const node = el("div", `card skeleton ${name}`);
    node.setAttribute("aria-hidden", "true");
    return node;
  };
  return [
    status,
    block("skeleton-score score-card"),
    block("skeleton-list fixes"),
    block("skeleton-list categories"),
  ];
};

/** A state without a report: a title, a text and the actions. */
const message = (title: string, text: string, ...actions: ReadonlyArray<Element>): Element => {
  const row = el("div", "message-actions");
  add(row, ...actions);
  return card("message", el("h2", "", title), el("p", "muted", text), row);
};

export const reportView = (ui: Ui, screen: ReportScreen): Element => {
  const view = el("div", `report report-${screen.result.kind}`);
  const { domain, result } = screen;
  const openSite = (): Element =>
    siteLink(ui, sitePage(ui, domain), ui.t("openSite"), "button button-quiet");
  const retry = (): Element => button("button", ui.t("tryAgain"), ui.retry);
  switch (result.kind) {
    case "report":
      add(view, ...reportBody(ui, result.report));
      break;
    case "loading":
      add(view, siteHeader(ui, domain, []), ...skeleton(ui));
      break;
    case "not_found":
      add(
        view,
        siteHeader(ui, domain, []),
        message(ui.t("noScan"), ui.t("noScanBody"), openSite()),
      );
      break;
    case "running":
      add(
        view,
        siteHeader(ui, domain, []),
        message(ui.t("running"), ui.t("runningBody"), retry(), openSite()),
      );
      break;
    case "failed":
      add(
        view,
        siteHeader(ui, domain, []),
        message(ui.t("loadFailed"), result.text ?? ui.t("noAnswer"), retry(), openSite()),
      );
  }
  return view;
};
