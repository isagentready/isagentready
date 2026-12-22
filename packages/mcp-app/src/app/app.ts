/**
 * The app view: Home and Report. `state.ts` holds the state, `report.ts` reads
 * the tool results, and the view modules draw a screen.
 *
 * - All data comes from the tools of the MCP server, through the host.
 * - The view starts no scan when it opens, and it stores nothing.
 * - A text of a scanned site goes into the page as a text, never as HTML.
 */
import { connectBridge, emptyContext, type HostContext, type HostPort } from "../bridge.ts";
import { languageOf } from "../config.ts";
import { add, el, showAddress } from "../dom.ts";
import { fill } from "../format.ts";
import { sizeReporter } from "../size.ts";
import { addressOf } from "./address.ts";
import type { AppConfig } from "./config.ts";
import { homeView } from "./home.ts";
import { type SiteResult, siteResultOf } from "./report.ts";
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
  let connected: () => void = () => undefined;
  const connection = new Promise<void>((resolve) => {
    connected = resolve;
  });

  const uiOf = (): Ui => {
    const language = languageOf(context.locale);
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
          void load(screen.domain);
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

  const render = (): void => {
    const ui = uiOf();
    const { screen } = current(state);
    page.lang = ui.language;
    document.title = screen.kind === "report" ? screen.domain : PRODUCT;
    root.dataset["screen"] = screen.kind;
    root.dataset["state"] = screen.kind === "report" ? screen.result.kind : "";
    bar.replaceChildren();
    if (canGoBack(state)) {
      const back = button("back", ui.t("back"), leave);
      back.insertBefore(icon("back"), back.firstChild);
      add(bar, back);
    } else {
      add(bar, brand());
    }
    main.replaceChildren(screenView(ui, screen));
  };

  const focusHeading = (): void => {
    window.scrollTo(0, 0);
    main.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  };

  /** Shows a new screen. The focus goes to its heading. */
  const show = (next: AppState): void => {
    state = next;
    status.textContent = "";
    render();
    focusHeading();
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
    const next = settle(state, id, result);
    if (next === state) {
      return;
    }
    state = next;
    if (current(state).id !== id) {
      return;
    }
    const hadFocus = main.contains(document.activeElement);
    render();
    if (hadFocus) {
      main.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    }
    announce(result);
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
    return reply.failure.kind === "closed" ? null : { kind: "failed", text: null };
  };

  /**
   * Loads the report of the current screen. A scan of an older methodology has
   * no report of contract 4.0: the tool then answers with an error, and the
   * view asks for contract 3.2.
   */
  const load = async (domain: string): Promise<void> => {
    const { id } = current(state);
    await connection;
    const newest = await read(domain, "4.0");
    const needsOlder = newest?.kind === "failed" && newest.text !== null;
    const older = needsOlder ? await read(domain, "3.2") : null;
    const result = older?.kind === "report" ? older : newest;
    if (result !== null) {
      finish(id, result);
    }
  };

  const openReport = (domain: string): void => {
    show(open(state, { kind: "report", domain, result: { kind: "loading" } }));
    void load(domain);
  };

  const showReport = (input: string): void => {
    const address = addressOf(input);
    state = replace(state, { kind: "home", input, refused: address === null });
    if (address === null) {
      render();
      main.querySelector<HTMLElement>("input")?.focus();
      return;
    }
    openReport(address.domain);
  };

  const applyContext = (next: HostContext): void => {
    const language = uiOf().language;
    context = next;
    if (next.theme !== null) {
      page.dataset["theme"] = next.theme;
    }
    if (next.fontSans !== null) {
      page.style.setProperty("--font", next.fontSans);
    }
    for (const [side, size] of Object.entries(next.safeArea)) {
      page.style.setProperty(`--safe-${side}`, `${size}px`);
    }
    connected();
    if (uiOf().language !== language) {
      render();
      // The texts of a report have the language of the call.
      const { screen } = current(state);
      if (screen.kind === "report" && screen.result.kind === "report") {
        void load(screen.domain);
      }
    }
    reportSize();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && !event.defaultPrevented && canGoBack(state)) {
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
      // The result of an entry tool holds no report. A host can also open the view with a report.
      onToolResult: (result) => {
        const opened = siteResultOf(result);
        if (opened.kind === "report") {
          show(open(state, { kind: "report", domain: opened.report.domain, result: opened }));
          state = settle(state, current(state).id, opened);
        }
      },
    },
  });
  const reportSize = sizeReporter(bridge, () => context);

  window.addEventListener("keydown", onKeyDown);
  render();
  new ResizeObserver(reportSize).observe(document.body);
};
