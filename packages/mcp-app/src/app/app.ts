/**
 * The app view: Home, Report and Progress. `state.ts` holds the state,
 * `report.ts` reads the tool results, `scan-flow.ts` starts a scan and waits for
 * it, and the view modules draw a screen.
 *
 * - All data comes from the tools of the MCP server, through the host.
 * - Only `scan-flow.ts` starts a scan, after a click on a button with the word
 *   "Scan". The view stores nothing.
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
import { noAnswer, type Report, reportedDomain, type SiteResult, siteResultFor } from "./report.ts";
import { reportView } from "./report-view.ts";
import { scanFlow } from "./scan-flow.ts";
import { scanView } from "./scan-view.ts";
import {
  type AppState,
  canGoBack,
  current,
  goBack,
  initialState,
  open,
  replace,
  type ReportScreen,
  type Screen,
  settle,
  type Site,
} from "./state.ts";
import { button, icon, scoreText, type Ui } from "./ui.ts";

const PRODUCT = "IsAgentReady";
const REPORT_TOOL = "get_scan_results";
/** A request waits this time for the connection. A slow host can still connect later. */
const CONNECTION_MS = 30_000;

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

const stateName = (screen: Screen): string => {
  switch (screen.kind) {
    case "home":
      return "";
    case "report":
      return screen.result.kind;
    case "scan":
      return screen.phase.kind;
  }
};

/** Whether the screen has no report yet, or one in another language than the view. */
const needsRead = (result: ReportScreen["result"], language: Ui["language"]): boolean =>
  result.kind === "loading" ||
  (result.kind === "report" &&
    result.report.language !== null &&
    result.report.language !== language);

const reportIn = (result: ReportScreen["result"]): Report | null =>
  result.kind === "report" ? result.report : null;

/** Whether the person waits for a scan. */
const isWaiting = (screen: Screen): boolean =>
  screen.kind === "scan" && screen.phase.kind === "running";

const isSameScan = (left: Report | null, right: Report | null): boolean =>
  left !== null &&
  right !== null &&
  left.scannedAt === right.scannedAt &&
  left.isCurrentContract === right.isCurrentContract;

/** Starts the app view in `root` with the messages of `port`. */
export const startApp = (config: AppConfig, root: HTMLElement, port: HostPort): void => {
  const page = document.documentElement;
  const { bar, main, status } = buildFrame(root);
  let state: AppState = initialState;
  let context: HostContext = emptyContext;
  /** `openai/locale` of the call that opened the view, for a host that gives no locale in its context. */
  let callLocale: string | null = null;
  /** Stops each timer of the current screen. */
  let stops: ReadonlyArray<() => void> = [];
  let connected: () => void = () => undefined;
  const nextAnswer = (): Promise<void> =>
    new Promise((resolve) => {
      connected = resolve;
    });
  let connection = nextAnswer();
  /**
   * Waits for the answer of the host to the connection. After a refusal, it asks
   * the host again. `false`: the answer took too long. A browser can stop the
   * timers of a view that nobody sees, so the clock decides, not the timer.
   */
  const whenConnected = async (): Promise<boolean> => {
    const stopAt = Date.now() + CONNECTION_MS;
    if (bridge.status() === "refused") {
      connection = nextAnswer();
      bridge.reconnect();
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, CONNECTION_MS);
    });
    await Promise.race([connection, limit]);
    clearTimeout(timer);
    return Date.now() < stopAt;
  };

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
      scanAddress,
      openReport,
      startScan: (site) => void scans.start(site),
      retry,
    };
  };

  const screenView = (ui: Ui, screen: Screen): Element => {
    switch (screen.kind) {
      case "home":
        return homeView(ui, screen, state.sites);
      case "report":
        return reportView(ui, screen);
      case "scan":
        return scanView(ui, screen);
    }
  };

  /** Draws the screen. The bar stays, so its button keeps the focus. */
  const renderScreen = (): void => {
    const ui = uiOf();
    const { screen } = current(state);
    document.title = screen.kind === "home" ? PRODUCT : screen.domain;
    root.dataset["screen"] = screen.kind;
    root.dataset["state"] = stateName(screen);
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

  const controls = (): ReadonlyArray<HTMLElement> => [
    ...root.querySelectorAll<HTMLElement>("a, button, h1, input, pre, summary"),
  ];

  /**
   * Draws the same screen again, with its texts in another language. The open
   * rows and the place of the focus stay.
   */
  const redraw = (draw: () => void): void => {
    const place = controls().findIndex((control) => control === document.activeElement);
    const rows = [...main.querySelectorAll("details")].map((row) => row.open);
    draw();
    main.querySelectorAll("details").forEach((row, index) => {
      row.open = rows[index] === true;
    });
    if (document.hasFocus()) {
      controls()[place]?.focus({ preventScroll: true });
    }
  };

  const stopTimers = (): void => {
    stops.forEach((stop) => stop());
    stops = [];
  };

  /** Shows a new screen. The focus goes to its heading. */
  const show = (next: AppState): void => {
    stopTimers();
    state = next;
    status.textContent = "";
    render();
    window.scrollTo(0, 0);
    focus(main, "h1");
    readWhenNeeded();
  };

  const leave = (): void => {
    if (canGoBack(state)) {
      show(goBack(state));
    }
  };

  const announce = (result: ReportScreen["result"]): void => {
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
      case "failed":
        status.textContent = `${ui.t("loadFailed")} ${result.text ?? ""}`;
    }
  };

  /** Gives the report screen `id` its result, when the person still looks at it. */
  const finish = (id: number, result: SiteResult): void => {
    const { id: shownId, screen } = current(state);
    if (shownId !== id || screen.kind !== "report") {
      return;
    }
    const before = reportIn(screen.result);
    if (result.kind === "running") {
      if (before === null) {
        scans.follow(screen);
      }
      return;
    }
    const after = reportIn(result);
    if (before !== null && after === null) {
      // A second read. The report on the screen is better than its failure.
      return;
    }
    state = settle(state, id, result);
    if (isSameScan(before, after)) {
      // The same report in another language is no news for a screen reader.
      status.textContent = "";
      redraw(renderScreen);
      return;
    }
    const hadFocus = main.contains(document.activeElement);
    renderScreen();
    if (hadFocus) {
      window.scrollTo(0, 0);
      focus(main, "h1");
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
      return siteResultFor(domain, reply.value);
    }
    return reply.failure.kind === "closed" ? null : noAnswer;
  };

  /**
   * Reads the report of contract 3.2 when the site has only that one: a scan of
   * an older methodology. Each other result stays, and a failed read keeps the
   * reason `contract`: the site has a report. A screen that is gone sends no request.
   */
  const withOlder = async (
    domain: string,
    newest: SiteResult | null,
    isShown: () => boolean,
  ): Promise<SiteResult | null> => {
    if (newest?.kind !== "failed" || newest.cause.kind !== "contract" || !isShown()) {
      return newest;
    }
    const older = await read(domain, "3.2");
    return older?.kind === "failed" ? { ...older, cause: newest.cause } : older;
  };

  /**
   * Reads the report of the current screen. The screen gets a new number, so an
   * answer to an earlier request for it does nothing.
   */
  const load = async (screen: ReportScreen): Promise<void> => {
    state = replace(state, screen);
    const { id } = current(state);
    const isShown = (): boolean => current(state).id === id;
    const isInTime = await whenConnected();
    if (!isShown()) {
      return;
    }
    if (!isInTime) {
      finish(id, noAnswer);
      return;
    }
    const newest = await read(screen.domain, "4.0");
    const result = await withOlder(screen.domain, newest, isShown);
    if (result !== null) {
      finish(id, result);
    }
  };

  /** Reads the report of a screen that has none, or that has one in another language. */
  const readWhenNeeded = (): void => {
    const { screen } = current(state);
    if (screen.kind === "report" && needsRead(screen.result, uiOf().language)) {
      void load(screen);
    }
  };

  /** Puts the text of the address field in the state, so that the field can go away. */
  const keepInput = (): void => {
    const { screen } = current(state);
    const input = main.querySelector("input");
    if (screen.kind === "home" && input !== null) {
      state = replace(state, { ...screen, input: input.value });
    }
  };

  const openReport = ({ domain, url }: Site): void => {
    keepInput();
    const result = { kind: "loading" } as const;
    show(open(state, { kind: "report", domain, url, recent: false, result }));
  };

  const scans = scanFlow({
    state: () => state,
    update: (next) => {
      state = next;
    },
    show,
    whileShown: (stop) => {
      stops = [...stops, stop];
    },
    say: (text) => {
      status.textContent = text;
    },
    find: (selector) => main.querySelector<HTMLElement>(selector),
    focus: (selector) => focus(main, selector),
    ui: uiOf,
    announce,
    whenConnected,
    callTool: (name, args) => bridge.callTool(name, args),
    read,
    withOlder,
  });

  const retry = (): void => {
    const { screen } = current(state);
    if (screen.kind === "report") {
      show(replace(state, { ...screen, result: { kind: "loading" } }));
    }
    if (screen.kind === "scan") {
      scans.checkAgain(screen);
    }
  };

  /** Runs `use` with the address of the field, or tells that it is no address. */
  const withAddress = (input: string, use: (site: Site) => void): void => {
    const address = addressOf(input);
    const problem = address === null ? "invalid" : null;
    state = replace(state, { kind: "home", input, problem });
    if (address === null) {
      renderScreen();
      focus(main, "input");
      return;
    }
    use(address);
  };
  const showReport = (input: string): void => withAddress(input, openReport);
  const scanAddress = (input: string): void => withAddress(input, (site) => void scans.start(site));

  const applyLocale = (change: () => void): void => {
    const { language } = uiOf();
    change();
    if (uiOf().language !== language) {
      keepInput();
      const { screen } = current(state);
      if (screen.kind === "report") {
        // A new number: the answer to a request in the earlier language does nothing.
        state = replace(state, screen);
      }
      // The text for a screen reader has the earlier language, and is no news.
      status.textContent = "";
      redraw(render);
      readWhenNeeded();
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
    // A host can send its context before it answers the connection.
    if (bridge.status() === "connected") {
      connected();
    }
    reportSize();
  };

  /**
   * The result of the call that opened the view. An entry tool gives no report.
   * A report of the host can have another language or contract, or only a part of
   * the checks. So the view takes only its domain, and reads the report itself.
   */
  const openResult = (result: ToolResult): void => {
    applyLocale(() => {
      callLocale = stringOf(result.meta["openai/locale"]) ?? callLocale;
    });
    const address = addressOf(reportedDomain(result) ?? "");
    // A person who waits for a scan keeps that screen. The report is in the conversation too.
    if (address !== null && !isWaiting(current(state).screen)) {
      openReport(address);
    }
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
      // Each request then fails at once, and the person sees that.
      onRefused: () => connected(),
      onTeardown: () => {
        stopTimers();
        // Without the host, a control can do nothing.
        root.inert = true;
        window.removeEventListener("keydown", onKeyDown);
      },
      onToolResult: openResult,
    },
  });
  const reportSize = sizeReporter(bridge, () => context);

  window.addEventListener("keydown", onKeyDown);
  render();
  new ResizeObserver(reportSize).observe(document.body);
};
