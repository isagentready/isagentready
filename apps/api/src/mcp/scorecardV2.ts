/**
 * Version 2 of the MCP App scorecard: one HTML document without dependencies.
 *
 * - It opens the MCP Apps bridge (`ui/initialize`, then
 *   `ui/notifications/initialized`) and takes the report from
 *   `ui/notifications/tool-result`.
 * - It keeps the listener of version 1 for a host that sends a result without
 *   the bridge, and it reads `window.openai.toolOutput` of the older ChatGPT
 *   bridge. The first result that arrives wins.
 * - It renders report contract 3.2 and 4.0. A `not_measurable` report shows
 *   the reason, not a score.
 * - It follows the theme of the host and shows each value of the report as it
 *   is. It computes no score, no percentage and no grade.
 * - It sets each text with `textContent`, never as HTML.
 *
 * docs/architecture/api-surface.md describes the resource.
 */
import { m, type Locale } from "@isagentready/i18n";
import { pipe } from "effect/Function";
import * as Str from "effect/String";
import { jsonText } from "../http/frame/json.ts";

/** The fixed URI of version 2. A host can cache a resource by its URI. */
export const SCORECARD_V2_URI = "ui://isagentready/score-report-v2.html";

/** The texts of the card in one locale. `{version}` and `{time}` are filled in the browser. */
const cardCopy = (locale: Locale): Readonly<Record<string, string>> => ({
  title: m.web_isagentready_report_0cf56f6f({}, { locale }),
  waiting: m.web_waiting_for_the_scan_result_23f10e8e({}, { locale }),
  scanning: m.default_scanning_e933f5c4({}, { locale }),
  running: m.web_the_scan_is_running_ask_for_bcd7ec91({}, { locale }),
  noScan: m.web_no_scan_of_this_site_yet_ca33ab97({}, { locale }),
  loadFailed: m.web_the_report_could_not_be_loaded_ea58ad6c({}, { locale }),
  canceled: m.web_the_tool_call_was_canceled_48375cce({}, { locale }),
  unsupported: m.web_this_card_cannot_show_this_report_dea2ad0d({}, { locale }),
  incomplete: m.web_incomplete_scan_dc63e558({}, { locale }),
  incompleteBody: m.web_the_scan_is_incomplete_so_the_06490169({}, { locale }),
  noIssues: m.web_no_priority_issues_16069f22({}, { locale }),
  notMeasurable: m.web_not_measurable_bd6f7669({}, { locale }),
  notApplicable: m.default_not_applicable_71bf4fd9({}, { locale }),
  unavailable: m.default_unavailable_71d96937({}, { locale }),
  scoreUnavailable: m.default_score_unavailable_ec5089d1({}, { locale }),
  categories: m.web_category_scores_196989e2({}, { locale }),
  fixFirst: m.web_fix_these_first_37fa53a7({}, { locale }),
  howToFix: m.rendering_how_to_fix_30169ad7({}, { locale }),
  grade: m.web_grade_3f78665e({}, { locale }),
  methodology: m.default_methodology_version_cb8cac3d({ version: "{version}" }, { locale }),
  scanned: m.default_scanned_time_5eb33f39({ time: "{time}" }, { locale }),
  fullReport: m.web_view_the_full_report_ae558c00({}, { locale }),
  high: m.web_high_priority_2c4f1e31({}, { locale }),
  medium: m.web_medium_priority_b5f0556c({}, { locale }),
});

/** JSON that is safe inside a `<script>` element: no `<` can close the element. */
const scriptJson = (value: unknown): string =>
  pipe(jsonText(value), Str.replaceAll("<", "\\u003c"), Str.replaceAll("\u2028", "\\u2028"));

const STYLE = `
      :root {
        color-scheme: light;
        --bg: #f7f5f0;
        --text: #16181f;
        --muted: #525660;
        --border: rgb(22 24 31 / 12%);
        --track: #e4dfd4;
        --primary: #08695b;
        --primary-text: #ffffff;
        --focus: oklch(31% 0.11 170);
        --high: #2dd4a8;
        --high-text: #08695b;
        --high-tint: #edfdf8;
        --mid: #fbbf24;
        --mid-text: #8a5306;
        --mid-tint: #fff9e6;
        --low: #e8614d;
        --low-text: #b02a2a;
        --low-tint: #fef0ee;
        --cat-access: #5057dc;
        --cat-content: #12714d;
        --cat-interaction: #075378;
        --cat-interfaces: #8c5506;
        --font: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
      }
      :root[data-theme="dark"] {
        color-scheme: dark;
        --bg: #12151c;
        --text: #eff0f4;
        --muted: #a3aab9;
        --border: rgb(239 240 244 / 14%);
        --track: rgb(239 240 244 / 10%);
        --primary: #2dd4a8;
        --primary-text: #06231c;
        --focus: oklch(78% 0.16 170);
        --high-text: #2dd4a8;
        --high-tint: rgb(45 212 168 / 12%);
        --mid-text: #fbbf24;
        --mid-tint: rgb(251 191 36 / 14%);
        --low-text: #f46360;
        --low-tint: rgb(232 97 77 / 14%);
        --cat-access: #6b83fb;
        --cat-content: #2dd4a8;
        --cat-interaction: #55b7cf;
        --cat-interfaces: #d4a843;
      }
      @media (prefers-color-scheme: dark) {
        :root:not([data-theme]) {
          color-scheme: dark;
          --bg: #12151c;
          --text: #eff0f4;
          --muted: #a3aab9;
          --border: rgb(239 240 244 / 14%);
          --track: rgb(239 240 244 / 10%);
          --primary: #2dd4a8;
          --primary-text: #06231c;
          --focus: oklch(78% 0.16 170);
          --high-text: #2dd4a8;
          --high-tint: rgb(45 212 168 / 12%);
          --mid-text: #fbbf24;
          --mid-tint: rgb(251 191 36 / 14%);
          --low-text: #f46360;
          --low-tint: rgb(232 97 77 / 14%);
          --cat-access: #6b83fb;
          --cat-content: #2dd4a8;
          --cat-interaction: #55b7cf;
          --cat-interfaces: #d4a843;
        }
      }
      * { box-sizing: border-box; }
      html, body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--font); line-height: 1.45; }
      body { padding: 1.25rem; }
      h1, h2, p, ol, ul { margin: 0; }
      ol, ul { padding: 0; list-style: none; }
      .card { container-type: inline-size; display: grid; gap: 1.25rem; max-width: 48rem; margin: 0 auto; }
      .layout { display: grid; gap: 1.25rem; }
      .head { display: grid; gap: .25rem; min-width: 0; }
      .summary { display: flex; gap: .875rem; align-items: center; }
      .body { display: grid; gap: 1.25rem; }
      @container (min-width: 34rem) {
        .layout.has-summary { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
        .layout.has-summary > .body { grid-column: 1 / -1; }
        .cats ul { grid-template-columns: 1fr 1fr; column-gap: 1.5rem; }
      }
      .eyebrow { display: flex; align-items: center; gap: .5rem; font-size: .75rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
      .eyebrow::before { content: ""; width: .625rem; height: .625rem; border-radius: .1875rem; background: var(--high); flex: none; }
      h1 { font-size: 1.375rem; font-weight: 800; letter-spacing: -.01em; line-height: 1.2; overflow-wrap: anywhere; }
      .meta { display: flex; flex-wrap: wrap; column-gap: .35em; font-size: .8125rem; color: var(--muted); }
      .meta span { white-space: nowrap; }
      .meta span:not(:last-child)::after { content: " \\00b7"; }
      .tile { display: grid; place-items: center; flex: none; width: 3.5rem; height: 3.5rem; border-radius: .875rem; border: 2px solid var(--border); font-size: 1.75rem; font-weight: 800; line-height: 1; }
      .tone-A { background: var(--high); border-color: var(--high); color: #06231c; }
      .tone-B { background: var(--high-tint); border-color: var(--high); color: var(--high-text); }
      .tone-C { background: var(--mid-tint); border-color: var(--mid); color: var(--mid-text); }
      .tone-D { background: var(--low-tint); border-color: var(--low); color: var(--low-text); }
      .tone-F { background: var(--low); border-color: var(--low); color: #2a0a06; }
      .score { display: grid; gap: .125rem; }
      .score-value { font-size: 2.25rem; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; }
      .score-max { font-size: 1rem; font-weight: 600; color: var(--muted); }
      .caption { font-size: .8125rem; color: var(--muted); }
      .notice { display: grid; gap: .5rem; padding: 1rem; border-radius: .875rem; border: 1px solid var(--border); border-left: 4px solid var(--low); }
      .notice h2 { font-size: 1rem; }
      .notice .label { font-size: .75rem; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
      section > h2 { font-size: .75rem; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: .625rem; }
      .cats ul { display: grid; row-gap: .875rem; }
      .cat { display: grid; gap: .375rem; min-width: 0; }
      .cat-row { display: flex; justify-content: space-between; gap: .75rem; font-size: .875rem; }
      .cat-label { font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
      .cat-value { font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .cat-off { font-size: .8125rem; color: var(--muted); }
      .bar { height: .375rem; border-radius: 999px; background: var(--track); overflow: hidden; }
      .bar > span { display: block; height: 100%; border-radius: inherit; background: var(--cat, var(--high)); }
      .cat-access_discovery { --cat: var(--cat-access); }
      .cat-readable_content { --cat: var(--cat-content); }
      .cat-interaction { --cat: var(--cat-interaction); }
      .cat-agent_interfaces { --cat: var(--cat-interfaces); }
      .issues li { display: flex; justify-content: space-between; align-items: baseline; gap: .75rem; padding: .625rem 0; border-top: 1px solid var(--border); font-size: .875rem; }
      .issues li:last-child { border-bottom: 1px solid var(--border); }
      .issue-name { font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
      @container (max-width: 26rem) { .issues li { flex-direction: column; align-items: flex-start; gap: .25rem; } }
      .chip { flex: none; font-size: .6875rem; font-weight: 700; letter-spacing: .04em; padding: .125rem .5rem; border-radius: 999px; white-space: nowrap; }
      .chip-high { background: var(--low-tint); color: var(--low-text); }
      .chip-medium { background: var(--mid-tint); color: var(--mid-text); }
      .status { display: flex; align-items: center; gap: .5rem; font-weight: 700; }
      .status::before { content: ""; width: .625rem; height: .625rem; border-radius: 999px; background: var(--high); animation: pulse 1.4s ease-in-out infinite; }
      @keyframes pulse { 50% { opacity: .35; } }
      @media (prefers-reduced-motion: reduce) { .status::before { animation: none; } }
      .actions { display: flex; }
      .button { display: inline-flex; align-items: center; justify-content: center; gap: .375rem; min-height: 2.75rem; padding: .625rem 1.125rem; border-radius: .75rem; background: var(--primary); color: var(--primary-text); font-weight: 700; font-size: .9375rem; text-decoration: none; }
      .button:hover { filter: brightness(1.08); }
      @container (max-width: 26rem) { .button { width: 100%; } }
      a:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
      .muted { color: var(--muted); }
      .link-text { font-size: .8125rem; color: var(--muted); overflow-wrap: anywhere; user-select: all; }
      .stack { display: grid; gap: .375rem; }
      .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
`;

const SCRIPT = `
      (() => {
        "use strict";
        const config = JSON.parse(document.getElementById("scorecard-config").textContent);
        const root = document.getElementById("card");
        const PROTOCOL_VERSION = "2026-01-26";
        const host = { context: {}, capabilities: {}, initialized: false, reportLocale: null };
        let current = { kind: "waiting" };
        let done = false;
        let nextId = 1;
        const pending = new Map();

        const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
        const post = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
        const request = (method, params) => {
          const id = nextId++;
          post({ id, method, params });
          return new Promise((resolve) => pending.set(id, resolve));
        };
        const notify = (method, params) => post({ method, params });

        const localeTag = (value) => (typeof value === "string" ? value.toLowerCase() : "");
        const language = () => {
          const preferred = host.reportLocale ?? localeTag(host.context.locale) ?? "";
          return preferred.startsWith("nl") ? "nl" : "en";
        };
        const t = (key, bindings = {}) =>
          Object.entries(bindings).reduce(
            (text, [name, value]) => text.replace("{" + name + "}", () => String(value)),
            config.copy[language()][key] ?? config.copy.en[key] ?? key,
          );

        const el = (tag, className, text) => {
          const node = document.createElement(tag);
          if (className) node.className = className;
          if (text !== undefined && text !== null) node.textContent = String(text);
          return node;
        };

        const formatDate = (value) => {
          if (typeof value !== "string") return null;
          const date = new Date(value);
          if (Number.isNaN(date.getTime())) return null;
          // A fixed locale: a malformed locale of the host would make Intl throw.
          const locale = language() === "nl" ? "nl-NL" : "en-US";
          return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date);
        };

        const reportUrl = (value) => {
          if (typeof value !== "string") return null;
          if (value.startsWith("/") && !value.startsWith("//")) return config.base + value;
          return value.startsWith(config.base + "/") ? value : null;
        };

        // Shows the address under the button, for a host that cannot open the link.
        const showAddress = (link) => {
          const actions = link.closest(".actions");
          if (!actions || actions.nextElementSibling?.classList.contains("link-text")) return;
          actions.after(el("p", "link-text", link.href));
        };

        const openLink = (event) => {
          const link = event.currentTarget;
          if (host.initialized && isObject(host.capabilities.openLinks)) {
            event.preventDefault();
            request("ui/open-link", { url: link.href }).then((response) => {
              if (response.error !== undefined) showAddress(link);
            });
          } else if (isObject(window.openai) && typeof window.openai.openExternal === "function") {
            event.preventDefault();
            window.openai.openExternal({ href: link.href });
          } else {
            showAddress(link);
          }
        };

        const linkButton = (href) => {
          const actions = el("p", "actions");
          const link = el("a", "button", t("fullReport"));
          link.href = href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.addEventListener("click", openLink);
          actions.append(link);
          return actions;
        };

        const head = (title, meta = []) => {
          const header = el("header", "head");
          header.append(el("p", "eyebrow", t("title")));
          header.append(el("h1", null, title));
          if (meta.length > 0) {
            const line = el("p", "meta");
            for (const part of meta) line.append(el("span", null, part));
            header.append(line);
          }
          return header;
        };

        const metaParts = (report) => {
          const parts = [];
          if (typeof report.methodology_version === "string") {
            parts.push(t("methodology", { version: report.methodology_version }));
          }
          const date = formatDate(report.scanned_at);
          if (date) parts.push(t("scanned", { time: date }));
          return parts;
        };

        const summary = (report) => {
          const box = el("div", "summary");
          const grade = report.letter_grade;
          const score = report.overall_score;
          if (!Number.isInteger(score) || typeof grade !== "string") {
            box.append(el("p", "caption", t("scoreUnavailable")));
            return box;
          }
          const tile = el("p", "tile tone-" + grade.charAt(0), grade);
          tile.setAttribute("aria-hidden", "true");
          const value = el("p", "score");
          const number = el("span", "score-value", score);
          number.append(el("span", "score-max", "/100"));
          value.append(number);
          value.append(el("span", "caption", t("grade") + " " + grade));
          box.append(tile, value);
          return box;
        };

        const categoryList = (categories) => {
          const section = el("section", "cats");
          section.append(el("h2", null, t("categories")));
          const list = el("ul");
          for (const category of categories.slice(0, 4)) {
            if (!isObject(category)) continue;
            const item = el("li", "cat cat-" + String(category.id));
            const row = el("div", "cat-row");
            row.append(el("span", "cat-label", category.label));
            item.append(row);
            if (category.state === "scored" && Number.isInteger(category.percentage)) {
              row.append(el("span", "cat-value", category.percentage + "%"));
              const bar = el("div", "bar");
              bar.setAttribute("aria-hidden", "true");
              const fill = el("span");
              fill.style.width = category.percentage + "%";
              bar.append(fill);
              item.append(bar);
            } else {
              const off = category.state === "not_applicable" ? "notApplicable" : "unavailable";
              item.append(el("span", "cat-off", t(off)));
            }
            list.append(item);
          }
          section.append(list);
          return section;
        };

        // Contract 3.2 keeps the list of version 1: 8 issues, each with its id.
        const issueList = (issues, legacy, scored) => {
          const shown = issues.filter(isObject).slice(0, legacy ? 8 : 5);
          if (shown.length === 0 && !scored) return null;
          const section = el("section", "issues");
          section.append(el("h2", null, t("fixFirst")));
          if (shown.length === 0) {
            section.append(el("p", "muted", t("noIssues")));
            return section;
          }
          const list = el("ol");
          for (const issue of shown) {
            const item = el("li");
            const label = legacy && typeof issue.id === "string" ? issue.id + ": " + issue.name : issue.name;
            item.append(el("span", "issue-name", label));
            if (issue.priority === "high" || issue.priority === "medium") {
              item.append(el("span", "chip chip-" + issue.priority, t(issue.priority)));
            }
            list.append(item);
          }
          section.append(list);
          return section;
        };

        const notice = (title, lines) => {
          const box = el("div", "notice");
          box.append(el("h2", null, title));
          for (const line of lines) {
            if (Array.isArray(line)) {
              box.append(el("p", "label", line[0]));
              box.append(el("p", null, line[1]));
            } else if (typeof line === "string" && line !== "") {
              box.append(el("p", null, line));
            }
          }
          return box;
        };

        // A blocker and a remedy of contract 4.0 hold their text in message.text.
        const messageText = (part) =>
          isObject(part) && isObject(part.message) && typeof part.message.text === "string" ? part.message.text : "";

        const reportView = (report) => {
          const layout = el("div", "layout");
          layout.append(head(report.domain, metaParts(report)));
          const body = el("div", "body");
          const outcome = isObject(report.outcome) ? report.outcome.status : "scored";
          if (outcome === "not_measurable") {
            const gate = isObject(report.access_gate) ? report.access_gate : {};
            const remedy = messageText(gate.remedy);
            body.append(
              notice(t("notMeasurable"), [messageText(gate.blocker), remedy ? [t("howToFix"), remedy] : ""]),
            );
          } else {
            if (outcome === "incomplete") {
              body.append(notice(t("incomplete"), [t("incompleteBody")]));
            } else {
              layout.classList.add("has-summary");
              layout.append(summary(report));
            }
            if (report.schema_version === "4" && Array.isArray(report.categories)) {
              body.append(categoryList(report.categories));
            }
            const issues = issueList(
              Array.isArray(report.issues) ? report.issues : [],
              report.schema_version !== "4",
              outcome === "scored",
            );
            if (issues) body.append(issues);
          }
          const url = reportUrl(report.report_url);
          if (url) body.append(linkButton(url));
          layout.append(body);
          return layout;
        };

        const stateView = (result) => {
          const layout = el("div", "layout");
          layout.append(head(result.domain));
          const body = el("div", "body");
          if (result.state === "not_found") {
            body.append(el("p", "muted", t("noScan")));
          } else {
            const status = el("div", "stack");
            status.append(el("p", "status", t("scanning")), el("p", "muted", t("running")));
            body.append(status);
            const url = reportUrl(result.report_url);
            if (url) body.append(linkButton(url));
          }
          layout.append(body);
          return layout;
        };

        const messageView = (title, detail) => {
          const layout = el("div", "layout");
          layout.append(head(title));
          if (detail) {
            const body = el("div", "body");
            body.append(el("p", "muted", detail));
            layout.append(body);
          }
          return layout;
        };

        const REPORT_VERSIONS = ["1", "2", "3", "4"];
        const STATES = ["started", "pending", "running", "not_found"];

        const viewOf = (current) => {
          switch (current.kind) {
            case "report":
              return reportView(current.report);
            case "state":
              return stateView(current.result);
            case "error":
              return messageView(t("loadFailed"), current.text);
            case "canceled":
              return messageView(t("canceled"), null);
            case "unsupported":
              return messageView(t("unsupported"), null);
            default:
              return messageView(t("waiting"), null);
          }
        };

        const render = () => {
          document.documentElement.lang = language();
          document.title = current.kind === "report" ? t("title") + ": " + current.report.domain : t("title");
          root.dataset.state = current.kind;
          root.replaceChildren(viewOf(current));
        };

        const localeOfUrl = (value) => {
          const match = typeof value === "string" ? /^\\/(en|nl)\\//.exec(value) : null;
          return match ? match[1] : null;
        };

        const classify = (result) => {
          if (!isObject(result)) return null;
          if (result.isError === true) {
            const text = Array.isArray(result.content)
              ? result.content.filter((part) => isObject(part) && part.type === "text").map((part) => part.text).join(" ")
              : "";
            return { kind: "error", text };
          }
          const content = result.structuredContent;
          if (!isObject(content)) return { kind: "unsupported" };
          if (REPORT_VERSIONS.includes(content.schema_version) && typeof content.domain === "string") {
            return { kind: "report", report: content };
          }
          if (STATES.includes(content.state) && typeof content.domain === "string") {
            return { kind: "state", result: content };
          }
          return { kind: "unsupported" };
        };

        // A fallback path (no bridge) gives only a report or a scan state. An empty
        // placeholder there must not block the result of the bridge.
        const show = (result, fallback = false) => {
          if (done) return;
          const next = classify(result);
          if (next === null) return;
          if (fallback && next.kind !== "report" && next.kind !== "state") return;
          done = true;
          current = next;
          const fromUrl = next.kind === "report" ? localeOfUrl(next.report.report_url) : null;
          host.reportLocale = host.reportLocale ?? fromUrl;
          render();
        };

        const applyContext = (context) => {
          if (!isObject(context)) return;
          const locale = host.context.locale;
          host.context = { ...host.context, ...context };
          const theme = host.context.theme;
          if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
          const styles = isObject(host.context.styles) ? host.context.styles.variables : null;
          const font = isObject(styles) ? styles["--font-sans"] : null;
          if (typeof font === "string" && font !== "") document.documentElement.style.setProperty("--font", font);
          const limits = isObject(host.context.containerDimensions) ? host.context.containerDimensions : {};
          document.documentElement.style.maxWidth = Number.isFinite(limits.maxWidth) ? limits.maxWidth + "px" : "";
          // A new theme changes only the styles. A new locale changes the texts.
          if (host.context.locale !== locale) render();
          reportSize();
        };

        // The size of the content, within a maximum height of the host. The frame
        // scrolls when the content is taller.
        // A host can answer a size with new dimensions. The card sends a size only
        // when it differs from the last one, so the two cannot loop.
        let lastSize = "";
        const reportSize = () => {
          if (!host.initialized) return;
          const box = document.body.getBoundingClientRect();
          const limits = isObject(host.context.containerDimensions) ? host.context.containerDimensions : {};
          const width = Math.ceil(box.width);
          const height = Math.ceil(box.height);
          const size = {
            width: Number.isFinite(limits.maxWidth) ? Math.min(width, limits.maxWidth) : width,
            height: Number.isFinite(limits.maxHeight) ? Math.min(height, limits.maxHeight) : height,
          };
          const key = size.width + "x" + size.height;
          if (key === lastSize) return;
          lastSize = key;
          notify("ui/notifications/size-changed", size);
        };

        window.addEventListener("message", (event) => {
          if (event.source !== window.parent) return;
          const message = event.data;
          if (!isObject(message)) return;
          if (message.method === undefined && message.id !== undefined && pending.has(message.id)) {
            const resolve = pending.get(message.id);
            pending.delete(message.id);
            resolve(message);
            return;
          }
          switch (message.method) {
            case "ui/notifications/tool-input": {
              const args = isObject(message.params) ? message.params.arguments : null;
              const locale = isObject(args) ? localeTag(args.locale) : "";
              if (locale === "en" || locale === "nl") {
                host.reportLocale = locale;
                render();
              }
              return;
            }
            case "ui/notifications/tool-result":
              show(message.params);
              return;
            case "ui/notifications/tool-cancelled":
              if (!done) {
                done = true;
                current = { kind: "canceled" };
                render();
              }
              return;
            case "ui/notifications/host-context-changed":
              applyContext(message.params);
              return;
            case "ui/resource-teardown":
            case "ping":
              post({ id: message.id, result: {} });
              return;
            case undefined: {
              // Version 1: a host that sends the result without the bridge.
              if (isObject(message.params) && isObject(message.params.structuredContent)) show(message.params, true);
              else if (isObject(message.structuredContent)) show(message, true);
              return;
            }
            default:
              if (message.id !== undefined) {
                post({ id: message.id, error: { code: -32601, message: "Method not found" } });
              } else if (isObject(message.params) && isObject(message.params.structuredContent)) {
                // Version 1 read the result of any notification that holds one.
                show(message.params, true);
              }
          }
        });

        const readOpenAiGlobals = () => {
          const openai = window.openai;
          if (!isObject(openai)) return;
          if (!host.initialized) {
            applyContext({
              ...(typeof openai.theme === "string" ? { theme: openai.theme } : {}),
              ...(typeof openai.locale === "string" ? { locale: openai.locale } : {}),
            });
          }
          if (isObject(openai.toolOutput)) show({ structuredContent: openai.toolOutput }, true);
        };
        window.addEventListener("openai:set_globals", readOpenAiGlobals);

        render();
        readOpenAiGlobals();
        new ResizeObserver(reportSize).observe(document.body);

        request("ui/initialize", {
          protocolVersion: PROTOCOL_VERSION,
          appInfo: { name: "IsAgentReady scorecard", version: "2.0.0" },
          appCapabilities: { availableDisplayModes: ["inline"] },
        }).then((response) => {
          if (!isObject(response.result)) return;
          if (isObject(response.result.hostCapabilities)) host.capabilities = response.result.hostCapabilities;
          applyContext(response.result.hostContext);
          // The first message after the answer is the initialized notification.
          host.initialized = true;
          notify("ui/notifications/initialized", {});
          reportSize();
        });
      })();
`;

/** The HTML of version 2 for the site at `baseUrl`, with the texts of each locale. */
export const scorecardV2Html = (baseUrl: string): string => {
  const config = scriptJson({
    base: baseUrl,
    copy: { en: cardCopy("en"), nl: cardCopy("nl") },
  });
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
    <title>IsAgentReady</title>
    <style>${STYLE}    </style>
  </head>
  <body>
    <main id="card" class="card" aria-live="polite"></main>
    <script type="application/json" id="scorecard-config">${config}</script>
    <script>${SCRIPT}    </script>
  </body>
</html>
`;
};
