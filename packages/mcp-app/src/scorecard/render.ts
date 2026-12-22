/**
 * The DOM of the scorecard. It shows each value of the report as it is, and
 * computes no score, no percentage and no grade.
 */
import { type Fields, fieldsOf, isFields, listOf, stringOf } from "../values.ts";
import type { Card } from "./card.ts";
import type { CardText, ScorecardConfig } from "./config.ts";
import { add, el } from "./dom.ts";

export interface RenderContext {
  readonly config: ScorecardConfig;
  readonly language: "en" | "nl";
  /** Runs on a click on the link to the full report. */
  readonly onOpenLink: (event: Event, link: HTMLAnchorElement) => void;
}

type Bindings = Readonly<Record<string, string>>;

export const text = (view: RenderContext, key: CardText, bindings: Bindings = {}): string =>
  Object.entries(bindings).reduce(
    (result, [name, value]) => result.replace(`{${name}}`, () => value),
    view.config.copy[view.language][key],
  );

const integerOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;

const formatDate = (view: RenderContext, value: unknown): string | null => {
  const date = new Date(stringOf(value) ?? Number.NaN);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  // A fixed locale: a malformed locale of the host would make Intl throw.
  const locale = view.language === "nl" ? "nl-NL" : "en-US";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date);
};

/** The absolute URL of a report on the site, or `null` for another origin. */
const reportUrl = (view: RenderContext, value: unknown): string | null => {
  const { base } = view.config;
  const url = stringOf(value) ?? "";
  if (url.startsWith("/") && !url.startsWith("//")) {
    return `${base}${url}`;
  }
  return url.startsWith(`${base}/`) ? url : null;
};

const addReportLink = (view: RenderContext, body: Element, value: unknown): void => {
  const url = reportUrl(view, value);
  if (url === null) {
    return;
  }
  const link = el("a", "button", text(view, "fullReport"));
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.addEventListener("click", (event) => view.onOpenLink(event, link));
  const actions = el("p", "actions");
  add(actions, link);
  add(body, actions);
};

/** Shows the address under the button, for a host that cannot open the link. */
export const showAddress = (link: HTMLAnchorElement): void => {
  const actions = link.closest(".actions");
  if (actions !== null && actions.nextElementSibling?.classList.contains("link-text") !== true) {
    actions.insertAdjacentElement("afterend", el("p", "link-text", link.href));
  }
};

const head = (
  view: RenderContext,
  title: string,
  meta: ReadonlyArray<string> = [],
): HTMLElement => {
  const header = el("header", "head");
  add(header, el("p", "eyebrow", text(view, "title")), el("h1", "", title));
  if (meta.length > 0) {
    const line = el("p", "meta");
    add(line, ...meta.map((part) => el("span", "", part)));
    add(header, line);
  }
  return header;
};

const metaParts = (view: RenderContext, report: Fields): ReadonlyArray<string> => {
  const version = stringOf(report["methodology_version"]);
  const time = formatDate(view, report["scanned_at"]);
  return [
    ...(version === null ? [] : [text(view, "methodology", { version })]),
    ...(time === null ? [] : [text(view, "scanned", { time })]),
  ];
};

const summary = (view: RenderContext, report: Fields): Element => {
  const box = el("div", "summary");
  const grade = stringOf(report["letter_grade"]);
  const score = integerOf(report["overall_score"]);
  if (score === null || grade === null) {
    add(box, el("p", "caption", text(view, "scoreUnavailable")));
    return box;
  }
  const tile = el("p", `tile tone-${grade.charAt(0)}`, grade);
  tile.setAttribute("aria-hidden", "true");
  const number = el("span", "score-value", `${score}`);
  add(number, el("span", "score-max", "/100"));
  const value = el("p", "score");
  add(value, number, el("span", "caption", `${text(view, "grade")} ${grade}`));
  add(box, tile, value);
  return box;
};

const categoryItem = (view: RenderContext, category: Fields): Element => {
  const item = el("li", `cat cat-${stringOf(category["id"]) ?? ""}`);
  const row = el("div", "cat-row");
  add(row, el("span", "cat-label", stringOf(category["label"]) ?? ""));
  add(item, row);
  const percentage = integerOf(category["percentage"]);
  if (category["state"] === "scored" && percentage !== null) {
    add(row, el("span", "cat-value", `${percentage}%`));
    const bar = el("div", "bar");
    bar.setAttribute("aria-hidden", "true");
    const fill = el("span");
    fill.style.width = `${percentage}%`;
    add(bar, fill);
    add(item, bar);
  } else {
    const off = category["state"] === "not_applicable" ? "notApplicable" : "unavailable";
    add(item, el("span", "cat-off", text(view, off)));
  }
  return item;
};

const categoryList = (view: RenderContext, categories: ReadonlyArray<unknown>): Element => {
  const section = el("section", "cats");
  const list = el("ul");
  const shown = categories.slice(0, 4).filter(isFields);
  add(list, ...shown.map((category) => categoryItem(view, category)));
  add(section, el("h2", "", text(view, "categories")), list);
  return section;
};

const issueItem = (view: RenderContext, issue: Fields, withId: boolean): Element => {
  const item = el("li");
  const name = stringOf(issue["name"]) ?? "";
  const id = stringOf(issue["id"]);
  add(item, el("span", "issue-name", withId && id !== null ? `${id}: ${name}` : name));
  const priority = issue["priority"];
  if (priority === "high" || priority === "medium") {
    add(item, el("span", `chip chip-${priority}`, text(view, priority)));
  }
  return item;
};

/** Adds the issues. Contract 3.2 keeps the list of version 1: 8 issues, each with its id. */
const addIssues = (view: RenderContext, body: Element, report: Fields, scored: boolean): void => {
  const legacy = report["schema_version"] !== "4";
  const shown = listOf(report["issues"])
    .filter(isFields)
    .slice(0, legacy ? 8 : 5);
  if (shown.length === 0 && !scored) {
    return;
  }
  const section = el("section", "issues");
  add(section, el("h2", "", text(view, "fixFirst")));
  if (shown.length === 0) {
    add(section, el("p", "muted", text(view, "noIssues")));
  } else {
    const list = el("ol");
    add(list, ...shown.map((issue) => issueItem(view, issue, legacy)));
    add(section, list);
  }
  add(body, section);
};

const notice = (title: string, ...lines: ReadonlyArray<Element>): Element => {
  const box = el("div", "notice");
  add(box, el("h2", "", title), ...lines);
  return box;
};

/** A blocker and a remedy of contract 4.0 hold their text in `message.text`. */
const messageText = (part: unknown): string =>
  stringOf(fieldsOf(fieldsOf(part)["message"])["text"]) ?? "";

const notMeasurable = (view: RenderContext, report: Fields): Element => {
  const gate = fieldsOf(report["access_gate"]);
  const blocker = messageText(gate["blocker"]);
  const remedy = messageText(gate["remedy"]);
  return notice(
    text(view, "notMeasurable"),
    ...(blocker === "" ? [] : [el("p", "", blocker)]),
    ...(remedy === "" ? [] : [el("p", "label", text(view, "howToFix")), el("p", "", remedy)]),
  );
};

const reportView = (view: RenderContext, domain: string, report: Fields): Element => {
  const layout = el("div", "layout");
  const body = el("div", "body");
  add(layout, head(view, domain, metaParts(view, report)));
  const outcome = isFields(report["outcome"]) ? report["outcome"]["status"] : "scored";
  if (outcome === "not_measurable") {
    add(body, notMeasurable(view, report));
  } else {
    if (outcome === "incomplete") {
      const explanation = el("p", "", text(view, "incompleteBody"));
      add(body, notice(text(view, "incomplete"), explanation));
    } else {
      layout.classList.add("has-summary");
      add(layout, summary(view, report));
    }
    const categories = report["categories"];
    if (report["schema_version"] === "4" && Array.isArray(categories)) {
      add(body, categoryList(view, categories));
    }
    addIssues(view, body, report, outcome === "scored");
  }
  addReportLink(view, body, report["report_url"]);
  add(layout, body);
  return layout;
};

const stateView = (view: RenderContext, domain: string, result: Fields): Element => {
  const layout = el("div", "layout");
  const body = el("div", "body");
  if (result["state"] === "not_found") {
    add(body, el("p", "muted", text(view, "noScan")));
  } else {
    const status = el("div", "stack");
    add(status, el("p", "status", text(view, "scanning")), el("p", "muted", text(view, "running")));
    add(body, status);
    addReportLink(view, body, result["report_url"]);
  }
  add(layout, head(view, domain), body);
  return layout;
};

const messageView = (view: RenderContext, title: CardText, detail = ""): Element => {
  const layout = el("div", "layout");
  add(layout, head(view, text(view, title)));
  if (detail !== "") {
    const body = el("div", "body");
    add(body, el("p", "muted", detail));
    add(layout, body);
  }
  return layout;
};

export const cardView = (view: RenderContext, card: Card): Element => {
  switch (card.kind) {
    case "report":
      return reportView(view, card.domain, card.report);
    case "state":
      return stateView(view, card.domain, card.result);
    case "error":
      return messageView(view, "loadFailed", card.text);
    case "canceled":
    case "unsupported":
    case "waiting":
      return messageView(view, card.kind);
  }
};
