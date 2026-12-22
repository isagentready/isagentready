/** The parts that each screen of the app view uses. */
import type { Language } from "../config.ts";
import { add, el } from "../dom.ts";
import type { AppText } from "./config.ts";
import type { Report } from "./report.ts";
import type { Site } from "./state.ts";

/** What a screen gets to draw itself. */
export interface Ui {
  readonly t: (key: AppText, bindings?: Readonly<Record<string, string>>) => string;
  readonly language: Language;
  /** The origin of the site. */
  readonly base: string;
  readonly onOpenLink: (event: Event, link: HTMLAnchorElement) => void;
  /** Opens the report of the address in the field of Home. */
  readonly showReport: (input: string) => void;
  /** Starts a scan of the address in the field of Home. */
  readonly scanAddress: (input: string) => void;
  readonly openReport: (site: Site) => void;
  /** Starts a scan. Only a button with the word "Scan" calls it. */
  readonly startScan: (site: Site) => void;
  /** Opens the address fields of a comparison, with the site in the first one. */
  readonly openPair: (site: Site) => void;
  /** Compares two sites. It can start two scans, so only a button with the word "Scan" calls it. */
  readonly compare: (left: string, right: string) => void;
  /** Reads the report of the current screen again. */
  readonly retry: () => void;
}

const SVG = "http://www.w3.org/2000/svg";

const ICONS = {
  back: "M15 5l-7 7 7 7",
  chevron: "M6 9l6 6 6-6",
  external: "M8 16L17 7M9 7h8v8",
  pass: "M6 12.5l4 4 8-9",
  partial: "M7 12h10",
  fail: "M8 8l8 8M16 8l-8 8",
  not_measured: "M12 7v6M12 17h.01",
  skip: "M12 12h.01",
} as const;

/** A line icon. It has no name, so a text must be next to it. */
export const icon = (name: keyof typeof ICONS): Element => {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", ICONS[name]);
  svg.appendChild(path);
  return svg;
};

export const button = (
  className: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement => {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
};

/** A link to a page of the site. The host opens it. */
export const siteLink = (ui: Ui, href: string, label: string, className: string): Element => {
  const link = el("a", className, label);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  add(link, icon("external"));
  link.addEventListener("click", (event) => ui.onOpenLink(event, link));
  const actions = el("div", "actions");
  add(actions, link);
  return actions;
};

/** The page of a domain on the site. */
export const sitePage = (ui: Ui, domain: string): string =>
  `${ui.base}/${ui.language}/scan/${encodeURIComponent(domain)}`;

/** The favicon of a site, or its first letter when the image does not load. */
export const favicon = (ui: Ui, domain: string): Element => {
  const box = el("span", "favicon", domain.charAt(0).toUpperCase());
  box.setAttribute("aria-hidden", "true");
  const image = el("img");
  image.alt = "";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("load", () => box.replaceChildren(image));
  image.src = `${ui.base}/favicon/${encodeURIComponent(domain)}`;
  return box;
};

/** The grade as a colored tile. The score is next to it as a text. */
export const gradeTile = (grade: string): Element => {
  const tile = el("span", `tile tone-${grade.charAt(0)}`, grade);
  tile.setAttribute("aria-hidden", "true");
  return tile;
};

/** The heading of a screen. It gets the focus when the screen opens. */
export const heading = (text: string): HTMLElement => {
  const node = el("h1", "", text);
  node.tabIndex = -1;
  return node;
};

export const card = (className: string, ...children: ReadonlyArray<Element>): HTMLElement => {
  const node = el("section", `card ${className}`.trim());
  add(node, ...children);
  return node;
};

/** The grade and the score as one text, for a screen reader. */
export const scoreText = (ui: Ui, score: Report["score"]): string =>
  score === null ? ui.t("scoreUnavailable") : `${ui.t("grade")} ${score.grade}, ${score.value}/100`;

/** Short texts on one line. The style puts a dot between them, so each text needs its own element. */
export const metaLine = (
  tag: "p" | "span",
  className: string,
  parts: ReadonlyArray<Element>,
): Element => {
  const line = el(tag, className);
  add(line, ...parts);
  return line;
};

export const siteHeader = (ui: Ui, domain: string, meta: ReadonlyArray<string>): Element => {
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

/** A state without a report: a title, a text and the actions. */
export const message = (
  title: string,
  text: string,
  ...actions: ReadonlyArray<Element>
): Element => {
  const row = el("div", "message-actions");
  add(row, ...actions);
  return card("message", el("h2", "", title), el("p", "muted", text), row);
};

/** The link to the page of a domain on the site. */
export const openSiteLink = (ui: Ui, domain: string): Element =>
  siteLink(ui, sitePage(ui, domain), ui.t("openSite"), "button button-quiet");

interface AddressField {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly error: string | null;
  readonly onEnter: () => void;
}

/**
 * An address field with its label and its error. It is in no `form`: a host gives
 * the iframe no `allow-forms`, and the browser then drops the submit event.
 */
export const addressField = (
  options: AddressField,
): { readonly box: HTMLElement; readonly input: HTMLInputElement } => {
  const { id, error } = options;
  const box = el("div", "address");
  const label = el("label", "label", options.label);
  label.htmlFor = id;
  const input = el("input", "field");
  input.id = id;
  input.name = id;
  // Not `url`: that type refuses an address without a scheme.
  input.type = "text";
  input.inputMode = "url";
  input.autocapitalize = "none";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "example.com";
  input.value = options.value;
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      options.onEnter();
    }
  });
  add(box, label, input);
  if (error !== null) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", `${id}-error`);
    const line = el("p", "field-error", error);
    line.id = `${id}-error`;
    add(box, line);
  }
  return { box, input };
};

/** A site with its score. A click opens its report. */
export const siteRow = (ui: Ui, domain: string, score: Report["score"]): Element => {
  const item = el("li");
  const open = button("site", "", () => ui.openReport({ domain, url: `https://${domain}` }));
  add(open, favicon(ui, domain), el("span", "site-name", domain));
  if (score !== null) {
    const value = el("span", "site-score", `${score.value}`);
    value.setAttribute("aria-hidden", "true");
    add(open, value, gradeTile(score.grade));
  }
  add(open, el("span", "sr-only", scoreText(ui, score)), icon("chevron"));
  add(item, open);
  return item;
};

export const notice = (title: string, ...lines: ReadonlyArray<Element>): Element =>
  card("notice", el("h2", "", title), ...lines);
