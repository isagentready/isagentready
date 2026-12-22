/** The Home screen: the address field and the sites of this instance. */
import { add, el } from "../dom.ts";
import type { AppState, Screen } from "./state.ts";
import { addressField, button, card, heading, siteRow, type Ui } from "./ui.ts";

type HomeScreen = Extract<Screen, { kind: "home" }>;

const PROBLEM_TEXT = { invalid: "badAddress", refused: "refusedAddress" } as const;

const addressForm = (ui: Ui, { input: value, problem }: HomeScreen): Element => {
  const { box, input } = addressField({
    id: "website",
    label: ui.t("website"),
    value,
    error: problem === null ? null : ui.t(PROBLEM_TEXT[problem]),
    onEnter: () => ui.showReport(input.value),
  });
  const actions = el("div", "address-actions");
  add(
    actions,
    button("button", ui.t("showReport"), () => ui.showReport(input.value)),
    button("button button-quiet", ui.t("scan"), () => ui.scanAddress(input.value)),
  );
  add(box, actions);
  return box;
};

export const homeView = (ui: Ui, screen: HomeScreen, sites: AppState["sites"]): Element => {
  const view = el("div", "home");
  const intro = el("header", "intro");
  add(intro, heading(ui.t("headline")), el("p", "muted", ui.t("intro")));
  add(view, intro, card("", addressForm(ui, screen)));
  if (sites.length > 0) {
    const list = el("ul", "rows");
    add(list, ...sites.map((site) => siteRow(ui, site.domain, site.score)));
    add(view, card("", el("h2", "", ui.t("sites")), list));
  }
  return view;
};
