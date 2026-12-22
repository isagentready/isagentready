/** The parts that each screen of the app view uses. */
import type { Language } from "../config.ts";
import { add, el } from "../dom.ts";
import type { AppText } from "./config.ts";
import type { Report } from "./report.ts";

/** What a screen gets to draw itself. */
export interface Ui {
  readonly t: (key: AppText, bindings?: Readonly<Record<string, string>>) => string;
  readonly language: Language;
  /** The origin of the site. */
  readonly base: string;
  readonly onOpenLink: (event: Event, link: HTMLAnchorElement) => void;
  readonly showReport: (input: string) => void;
  readonly openReport: (domain: string) => void;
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
