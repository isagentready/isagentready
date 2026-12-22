/**
 * The app view: Home and Report. `state.ts` holds the state, `report.ts` reads
 * the tool results, and the view modules draw a screen.
 *
 * - All data comes from the tools of the MCP server, through the host.
 * - The view starts no scan when it opens, and it stores nothing.
 * - A text of a scanned site goes into the page as a text, never as HTML.
 */
import {
  connectBridge,
  emptyContext,
  type HostContext,
  type HostPort,
  type ToolResult,
} from "../bridge.ts";
import { languageOf } from "../config.ts";
import { add, el, showAddress } from "../dom.ts";
import { fill } from "../format.ts";
import { sizeReporter } from "../size.ts";
import { stringOf } from "../values.ts";
import { addressOf } from "./address.ts";
import type { AppConfig } from "./config.ts";
import { homeView } from "./home.ts";
import { noAnswer, type SiteResult, siteResultOf } from "./report.ts";
import { reportView } from "./report-view.ts";
import {
  type AppState,
  canGoBack,
  current,
  goBack,
  initialState,
  open,
  replace,
  type Screen,
  settle,
} from "./state.ts";
import { button, icon, scoreText, type Ui } from "./ui.ts";

const PRODUCT = "IsAgentReady";
const REPORT_TOOL = "get_scan_results";

/** The page of the view: the bar, the screen and the text for a screen reader. */
interface Frame {
  readonly bar: HTMLElement;
  readonly main: HTMLElement;
  readonly status: HTMLElement;
}

const buildFrame = (root: HTMLElement): Frame => {
  const bar = el("header", "topbar");
  const main = el("main");
  const status = el("p", "sr-only");
  status.setAttribute("role", "status");
  root.replaceChildren();
  add(root, bar, main, status);
  return { bar, main, status };
};

const brand = (): Element => {
  const box = el("p", "brand");
  const logo = el("img");
  logo.alt = "";
  logo.src = document.querySelector<HTMLLinkElement>("link[rel=icon]")?.href ?? "";
  add(box, logo, el("span", "", PRODUCT));
  return box;
};

/** Starts the app view in `root` with the messages of `port`. */
export const startApp = (config: AppConfig, root: HTMLElement, port: HostPort): void => {
  const page = document.documentElement;
  const { bar, main, status } = buildFrame(root);
  let state: AppState = initialState;
  let context: HostContext = emptyContext;
  /** `openai/locale` of the call that opened the view, for a host that gives no locale in its context. */
  let callLocale: string | null = null;
  let connected: () => void = () => undefined;
  const connection = new Promise<void>((resolve) => {
    connected = resolve;
  });

  const uiOf = (): Ui => {
    const language = languageOf(context.locale ?? callLocale);
    return {
      t: (key, bindings) => fill(config.copy[language][key], bindings),
      language,
      base: config.base,
      onOpenLink: (event, link) => {
        if (!bridge.canOpenLinks()) {
          showAddress(link);
          return;
        }
        event.preventDefault();
        void bridge.openLink(link.href).then((reply) => {
          if (!reply.ok && reply.failure.kind !== "closed") {
            showAddress(link);
          }
        });
      },
      showReport,
      openReport,
      retry: () => {
        const { screen } = current(state);
        if (screen.kind === "report") {
          show(replace(state, { ...screen, result: { kind: "loading" } }));
          void load();
        }
      },
    };
  };

  const screenView = (ui: Ui, screen: Screen): Element => {
    switch (screen.kind) {
      case "home":
        return homeView(ui, screen, state.sites);
      case "report":
        return reportView(ui, screen);
    }
  };

  /** Draws the screen. The bar stays, so its button keeps the focus. */
  const renderScreen = (): void => {
    const ui = uiOf();
    const { screen } = current(state);
    document.title = screen.kind === "report" ? screen.domain : PRODUCT;
    root.dataset["screen"] = screen.kind;
    root.dataset["state"] = screen.kind === "report" ? screen.result.kind : "";
    main.replaceChildren(screenView(ui, screen));
  };

  const render = (): void => {
    const ui = uiOf();
    page.lang = ui.language;
    bar.replaceChildren();
    if (canGoBack(state)) {
      const back = button("back", ui.t("back"), leave);
      back.insertBefore(icon("back"), back.firstChild);
      add(bar, back);
    } else {
      add(bar, brand());
    }
    renderScreen();
  };

  /** Moves the focus only when the view has it. The person can be in the text field of the host. */
  const focus = (parent: Element, selector: string): void => {
    if (document.hasFocus()) {
      parent.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    }
  };

  /** Shows a new screen. The focus goes to its heading. */
  const show = (next: AppState): void => {
    state = next;
    status.textContent = "";
    render();
    window.scrollTo(0, 0);
    focus(main, "h1");
  };

  const leave = (): void => {
    if (canGoBack(state)) {
      show(goBack(state));
    }
  };

  const announce = (result: SiteResult): void => {
    const ui = uiOf();
    switch (result.kind) {
      case "report": {
        const { domain, outcome, score } = result.report;
        const text = outcome === "not_measurable" ? ui.t("notMeasurable") : scoreText(ui, score);
        status.textContent = `${ui.t("reportReady", { domain })} ${text}`;
        return;
      }
      case "not_found":
        status.textContent = ui.t("noScan");
        return;
      case "running":
        status.textContent = ui.t("running");
        return;
      case "failed":
        status.textContent = `${ui.t("loadFailed")} ${result.text ?? ""}`;
    }
  };

  /** Gives a screen its result. The focus stays in the screen when the old nodes go away. */
  const finish = (id: number, result: SiteResult): void => {
    const { id: currentId, screen } = current(state);
    const hasReport =
      currentId === id && screen.kind === "report" && screen.result.kind === "report";
    if (hasReport && result.kind !== "report") {
      // A second read, for another language. The report on the screen is better than its failure.
      return;
    }
    const next = settle(state, id, result);
    if (next === state) {
      return;
    }
    state = next;
    if (currentId !== id) {
      return;
    }
    const hadFocus = main.contains(document.activeElement);
    renderScreen();
    if (hadFocus) {
      focus(main, "h1");
    }
    // A second read is no news for a screen reader.
    if (!hasReport) {
      announce(result);
    }
  };

  /** Reads the newest report. `null`: the host ended the view. */
  const read = async (domain: string, version: "4.0" | "3.2"): Promise<SiteResult | null> => {
    const locale = uiOf().language;
    const reply = await bridge.callTool(REPORT_TOOL, {
      domain,
      contract_version: version,
      locale,
    });
    if (reply.ok) {
      return siteResultOf(reply.value);
    }
    return reply.failure.kind === "closed" ? null : noAnswer;
  };

  /**
   * Reads the newest report, or the one of contract 3.2 when the site has only
   * that one: a scan of an older methodology.
   */
  const readReport = async (domain: string): Promise<SiteResult | null> => {
    const newest = await read(domain, "4.0");
    if (newest?.kind !== "failed" || newest.cause.kind !== "contract") {
      return newest;
    }
    return read(domain, "3.2");
  };

  /**
   * Loads the report of the current screen. The screen gets a new number, so an
   * answer to an earlier request for it does nothing.
   */
  const load = async (): Promise<void> => {
    const { screen } = current(state);
    if (screen.kind !== "report") {
      return;
    }
    state = replace(state, screen);
    const { id } = current(state);
    await connection;
    const result = await readReport(screen.domain);
    if (result !== null) {
      finish(id, result);
    }
  };

  const openReport = (domain: string): void => {
    show(open(state, { kind: "report", domain, result: { kind: "loading" } }));
    void load();
  };

  const showReport = (input: string): void => {
    const address = addressOf(input);
    state = replace(state, { kind: "home", input, refused: address === null });
    if (address === null) {
      renderScreen();
      focus(main, "input");
      return;
    }
    openReport(address.domain);
  };

  /** Draws the screen in another language. The input and the place of the focus stay. */
  const changeLanguage = (): void => {
    const { screen } = current(state);
    const { activeElement } = document;
    const input = main.querySelector("input");
    if (screen.kind === "home" && input !== null) {
      state = replace(state, { ...screen, input: input.value });
    }
    const focused = [
      [bar, bar, "button"],
      [input, main, "input"],
      [main, main, "h1"],
    ] as const;
    const place = focused.find(([area]) => area?.contains(activeElement) === true);
    render();
    if (place !== undefined) {
      focus(place[1], place[2]);
    }
    // The texts of a report have the language of the call.
    void load();
  };

  const applyLocale = (change: () => void): void => {
    const { language } = uiOf();
    change();
    if (uiOf().language !== language) {
      changeLanguage();
    }
  };

  const applyContext = (next: HostContext): void => {
    if (next.theme !== null) {
      page.dataset["theme"] = next.theme;
    }
    if (next.fontSans !== null) {
      page.style.setProperty("--font", next.fontSans);
    }
    for (const [side, size] of Object.entries(next.safeArea)) {
      page.style.setProperty(`--safe-${side}`, `${size}px`);
    }
    applyLocale(() => {
      context = next;
    });
    connected();
    reportSize();
  };

  /** The result of the call that opened the view. An entry tool gives no report. */
  const openResult = (result: ToolResult): void => {
    applyLocale(() => {
      callLocale = stringOf(result.meta["openai/locale"]);
    });
    const opened = siteResultOf(result);
    if (opened.kind !== "report") {
      return;
    }
    const { domain, isCurrentContract } = opened.report;
    if (!isCurrentContract) {
      // The assistant can ask for contract 3.2 of a new scan. The view needs contract 4.0.
      openReport(domain);
      return;
    }
    show(open(state, { kind: "report", domain, result: opened }));
    state = settle(state, current(state).id, opened);
    announce(opened);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      event.key === "Escape" &&
      !event.isComposing &&
      !event.defaultPrevented &&
      canGoBack(state)
    ) {
      event.preventDefault();
      leave();
    }
  };

  const bridge = connectBridge({
    port,
    appInfo: { name: PRODUCT, version: "1.0.0" },
    displayModes: ["fullscreen"],
    handlers: {
      onHostContext: applyContext,
      onTeardown: () => window.removeEventListener("keydown", onKeyDown),
      onToolResult: openResult,
    },
  });
  const reportSize = sizeReporter(bridge, () => context);

  window.addEventListener("keydown", onKeyDown);
  render();
  new ResizeObserver(reportSize).observe(document.body);
};
