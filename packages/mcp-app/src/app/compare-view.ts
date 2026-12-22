/** The two screens of a comparison: the address fields, and the result or its state. */
import { add, el } from "../dom.ts";
import type { ComparedSite, Comparison, SideState, Sides } from "./comparison.ts";
import type { AppText } from "./config.ts";
import { progress } from "./scan-view.ts";
import type { CompareScreen, PairScreen } from "./state.ts";
import {
  addressField,
  button,
  card,
  favicon,
  heading,
  message,
  notice,
  siteRow,
  type Ui,
} from "./ui.ts";

/** The text at each field for a problem. */
const PROBLEM_TEXT: Readonly<
  Record<NonNullable<PairScreen["problem"]>, { readonly left?: AppText; readonly right?: AppText }>
> = {
  invalid_left: { left: "badAddress" },
  invalid_right: { right: "badAddress" },
  same: { right: "sameSite" },
  // The server does not tell which address it refuses, so the text is for both fields.
  refused: {},
};

/** The text for two addresses of which the scanner refuses at least one. */
const refusedLine = (ui: Ui, inputs: ReadonlyArray<HTMLElement>): Element => {
  const line = el("p", "field-error", ui.t("refusedPair"));
  line.id = "pair-error";
  inputs.forEach((input) => input.setAttribute("aria-describedby", line.id));
  return line;
};

export const pairView = (ui: Ui, screen: PairScreen): Element => {
  const view = el("div", "home");
  const problem = screen.problem === null ? {} : PROBLEM_TEXT[screen.problem];
  const errorOf = (key: AppText | undefined): string | null =>
    key === undefined ? null : ui.t(key);
  const start = button("button", ui.t("scanCompare"), () =>
    ui.compare(left.input.value, right.input.value),
  );
  // Enter goes to the next control. Only a click on the button can start a scan.
  const left = addressField({
    id: "left",
    label: ui.t("firstSite"),
    value: screen.left,
    error: errorOf(problem.left),
    onEnter: () => right.input.focus(),
  });
  const right = addressField({
    id: "right",
    label: ui.t("secondSite"),
    value: screen.right,
    error: errorOf(problem.right),
    onEnter: () => start.focus(),
  });
  const intro = el("header", "intro");
  add(intro, heading(ui.t("compareTitle")), el("p", "muted", ui.t("compareBody")));
  const fields = el("div", "pair");
  add(fields, left.box, right.box);
  const refusal = screen.problem === "refused" ? [refusedLine(ui, [left.input, right.input])] : [];
  add(view, intro, card("pair-card", fields, ...refusal, start));
  return view;
};

const SIDE_TEXT: Readonly<Record<SideState, AppText>> = {
  running: "scanning",
  ready: "sideReady",
  failed: "scanUnfinished",
};

/** The state of both scans as one text, for a screen reader. */
export const sidesText = (
  ui: Ui,
  { left, right }: Pick<CompareScreen, "left" | "right">,
  sides: Sides,
): string =>
  [
    `${left.domain}: ${ui.t(SIDE_TEXT[sides.left])}`,
    `${right.domain}: ${ui.t(SIDE_TEXT[sides.right])}`,
  ].join(", ");

/** A site with the state of its scan. */
const sideState = (ui: Ui, domain: string, state: SideState): Element => {
  const item = el("li", "side");
  const text = el("span", "side-text");
  add(
    text,
    el("span", "site-name", domain),
    el("span", `side-state side-${state}`, ui.t(SIDE_TEXT[state])),
  );
  add(item, favicon(ui, domain), text);
  return item;
};

const list = (className: string, items: ReadonlyArray<Element>): Element => {
  const node = el("ul", className);
  add(node, ...items);
  return node;
};

type Comparable = Extract<Comparison, { comparable: true }>;

/** The sentence about the site with the higher score. */
export const winnerText = (ui: Ui, comparison: Comparable): string =>
  comparison.winner === "tie"
    ? ui.t("sameScore")
    : ui.t("higherScore", { domain: comparison[comparison.winner].domain });

const AREA_TEXT: Readonly<Record<string, AppText>> = {
  discovery: "areaDiscovery",
  structured_data: "areaStructuredData",
  semantics: "areaSemantics",
  agent_protocols: "areaAgentProtocols",
  security: "areaSecurity",
};

/** The score of one site in an area. `lead`: the difference, for the site with the higher score. */
const areaLine = (ui: Ui, site: ComparedSite, score: number, lead: number | null): Element => {
  const line = el("li", "area-line");
  const bar = el("span", "bar");
  bar.setAttribute("aria-hidden", "true");
  const fill = el("span");
  fill.style.width = `${score}%`;
  add(bar, fill);
  add(
    line,
    favicon(ui, site.domain),
    el("span", "sr-only", site.domain),
    bar,
    el("span", "percentage", `${score}%`),
    // The place of the text tells which site has the lead, so it needs no minus sign.
    el("span", "lead", lead === null ? "" : `+${lead}`.replace("-", "")),
  );
  return line;
};

const areaItem = (ui: Ui, comparison: Comparable, area: Comparable["areas"][number]): Element => {
  const item = el("li", "area");
  const key = AREA_TEXT[area.id];
  add(
    item,
    el("h3", "", key === undefined ? area.id : ui.t(key)),
    list("area-lines", [
      areaLine(ui, comparison.left, area.left, area.delta < 0 ? area.delta : null),
      areaLine(ui, comparison.right, area.right, area.delta > 0 ? area.delta : null),
    ]),
  );
  return item;
};

const comparable = (ui: Ui, comparison: Comparable): ReadonlyArray<Element> => [
  card(
    "gap",
    el("h2", "", ui.t("scoreGap")),
    el("p", "score-value", `${comparison.gap}`),
    el("p", "", winnerText(ui, comparison)),
  ),
  ...(comparison.areas.length === 0
    ? []
    : [
        card(
          "areas",
          el("h2", "", ui.t("areas")),
          list(
            "rows",
            comparison.areas.map((area) => areaItem(ui, comparison, area)),
          ),
        ),
      ]),
];

const OBSTACLE_TEXT = {
  methodology: "otherMethodology",
  version: "noMethodology",
  score: "sideWithoutScore",
  checks: "otherChecks",
} as const;

/** Why the two results have no comparison, as one text. */
export const obstacleText = (
  ui: Ui,
  { obstacle }: Extract<Comparison, { comparable: false }>,
): string => ui.t(OBSTACLE_TEXT[obstacle]);

/** Each of these texts has the word "Scan", because the tool can start a scan. */
const compareButton = (
  ui: Ui,
  { left, right }: CompareScreen,
  text: "scanBoth" | "scanCompare",
): Element => button("button", ui.t(text), () => ui.compare(left.url, right.url));

const endAction = (ui: Ui, screen: CompareScreen): Element => {
  switch (screen.phase.kind) {
    case "stopped":
      return button("button", ui.t("checkAgain"), ui.retry);
    case "scanned":
      return compareButton(ui, screen, "scanCompare");
    default:
      return compareButton(ui, screen, "scanBoth");
  }
};

const result = (ui: Ui, screen: CompareScreen, comparison: Comparison): ReadonlyArray<Element> => {
  const sites = [comparison.left, comparison.right];
  return [
    card(
      "sides-card",
      list(
        "sides",
        sites.map((site) => siteRow(ui, site.domain, site.score)),
      ),
    ),
    ...(comparison.comparable
      ? comparable(ui, comparison)
      : [
          notice(
            ui.t("notComparable"),
            el("p", "", obstacleText(ui, comparison)),
            // A new scan gives a site without a score no score. Its report tells the reason.
            ...(comparison.obstacle === "score" ? [] : [compareButton(ui, screen, "scanBoth")]),
          ),
        ]),
  ];
};

/** The title and the text of a comparison without a result. `null`: it runs, or it is ready. */
export const compareEnd = (
  ui: Ui,
  phase: CompareScreen["phase"],
): { readonly title: string; readonly body: string } | null => {
  switch (phase.kind) {
    case "running":
    case "ready":
      return null;
    case "stopped":
      return { title: ui.t("scanStopped"), body: ui.t("compareStoppedBody") };
    case "scanned":
      return { title: ui.t("bothReady"), body: ui.t("compareBody") };
    case "unfinished":
      return { title: ui.t("scanUnfinished"), body: ui.t("pairUnfinished") };
    case "limit":
      return {
        title: ui.t("scanLimit"),
        body: ui.t("scanLimitBody", { minutes: `${phase.minutes}` }),
      };
    case "failed":
      return { title: ui.t("compareFailed"), body: phase.text ?? ui.t("noAnswer") };
  }
};

const body = (ui: Ui, screen: CompareScreen): ReadonlyArray<Element> => {
  const { left, right, phase } = screen;
  const states = (sides: { readonly left: SideState; readonly right: SideState }): Element =>
    list("sides", [
      sideState(ui, left.domain, sides.left),
      sideState(ui, right.domain, sides.right),
    ]);
  switch (phase.kind) {
    case "ready":
      return result(ui, screen, phase.comparison);
    case "running":
      return [
        progress(ui, { startedAt: screen.startedAt, slow: phase.slow }),
        card("sides-card", states(phase.sides)),
      ];
    default: {
      const end = compareEnd(ui, phase);
      return [
        ...(end === null ? [] : [message(end.title, end.body, endAction(ui, screen))]),
        ...("sides" in phase ? [card("sides-card", states(phase.sides))] : []),
      ];
    }
  }
};

export const compareView = (ui: Ui, screen: CompareScreen): Element => {
  const view = el("div", "report comparison");
  add(view, heading(ui.t("comparison")), ...body(ui, screen));
  return view;
};
