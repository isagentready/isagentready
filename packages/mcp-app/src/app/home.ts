/** The Home screen: the address field and the sites of this instance. */
import { add, el } from "../dom.ts";
import type { AppState, Screen } from "./state.ts";
import { button, card, favicon, gradeTile, heading, icon, scoreText, type Ui } from "./ui.ts";

const FIELD_ID = "website";
const ERROR_ID = "website-error";

/**
 * The address field with its button. It is no `form` submit: a host gives the
 * iframe no `allow-forms`, and the browser then drops the submit event.
 */
const addressForm = (ui: Ui, screen: Extract<Screen, { kind: "home" }>): Element => {
  const form = el("div", "address");
  const label = el("label", "label", ui.t("website"));
  label.htmlFor = FIELD_ID;
  const field = el("input", "field");
  field.id = FIELD_ID;
  field.name = FIELD_ID;
  // Not `url`: that type refuses an address without a scheme.
  field.type = "text";
  field.inputMode = "url";
  field.autocapitalize = "none";
  field.autocomplete = "off";
  field.spellcheck = false;
  field.placeholder = "example.com";
  field.value = screen.input;
  add(form, label, field);
  if (screen.problem !== null) {
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", ERROR_ID);
    const error = el(
      "p",
      "field-error",
      ui.t(screen.problem === "invalid" ? "badAddress" : "refusedAddress"),
    );
    error.id = ERROR_ID;
    add(form, error);
  }
  const showReport = (): void => ui.showReport(field.value);
  const actions = el("div", "address-actions");
  add(
    actions,
    button("button", ui.t("showReport"), showReport),
    button("button button-quiet", ui.t("scan"), () => ui.scanAddress(field.value)),
  );
  add(form, actions);
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      showReport();
    }
  });
  return form;
};

const siteItem = (ui: Ui, site: AppState["sites"][number]): Element => {
  const item = el("li");
  const open = button("site", "", () =>
    ui.openReport({ domain: site.domain, url: `https://${site.domain}` }),
  );
  add(open, favicon(ui, site.domain), el("span", "site-name", site.domain));
  if (site.score !== null) {
    const score = el("span", "site-score", `${site.score.value}`);
    score.setAttribute("aria-hidden", "true");
    add(open, score, gradeTile(site.score.grade));
  }
  add(open, el("span", "sr-only", scoreText(ui, site.score)), icon("chevron"));
  add(item, open);
  return item;
};

export const homeView = (
  ui: Ui,
  screen: Extract<Screen, { kind: "home" }>,
  sites: AppState["sites"],
): Element => {
  const view = el("div", "home");
  const intro = el("header", "intro");
  add(intro, heading(ui.t("headline")), el("p", "muted", ui.t("intro")));
  add(view, intro, card("", addressForm(ui, screen)));
  if (sites.length > 0) {
    const list = el("ul", "rows");
    add(list, ...sites.map((site) => siteItem(ui, site)));
    add(view, card("", el("h2", "", ui.t("sites")), list));
  }
  return view;
};
