/**
 * Version 2 of the MCP App scorecard: the behavior of the view.
 *
 * - It takes the report from the bridge (`../bridge.ts`).
 * - It keeps the listener of version 1 for a host that sends a result without
 *   the bridge, and it reads `window.openai.toolOutput` of the older ChatGPT
 *   bridge. The first result that arrives wins.
 * - It renders report contract 3.2 and 4.0. A `not_measurable` report shows
 *   the reason, not a score.
 * - It follows the theme of the host.
 */
import { connectBridge, type HostContext, type HostPort, parseToolResult } from "../bridge.ts";
import { type Fields, fieldsOf, isFields, stringOf } from "../values.ts";
import { type Card, cardOf } from "./card.ts";
import type { ScorecardConfig } from "./config.ts";
import { cardView, type RenderContext, showAddress, text } from "./render.ts";

/** Starts the scorecard in `root` with the messages of `port`. */
export const startScorecard = (
  config: ScorecardConfig,
  root: HTMLElement,
  port: HostPort,
): void => {
  const page = document.documentElement;
  let context: HostContext = {
    theme: null,
    locale: null,
    fontSans: null,
    maxWidth: null,
    maxHeight: null,
  };
  /** The locale of the tool call or of the report. It wins from the locale of the host. */
  let reportLocale: string | null = null;
  let card: Card = { kind: "waiting" };
  let lastSize = "";

  const openaiGlobals = (): Fields => fieldsOf(Reflect.get(window, "openai"));

  const openLink = (event: Event, link: HTMLAnchorElement): void => {
    // After the teardown the card does nothing. The browser follows the link.
    if (bridge.status() === "closed") {
      return;
    }
    const openai = openaiGlobals();
    const openExternal = openai["openExternal"];
    if (bridge.canOpenLinks()) {
      event.preventDefault();
      void bridge.openLink(link.href).then((reply) => {
        if (!reply.ok && reply.failure.kind !== "closed") {
          showAddress(link);
        }
      });
    } else if (typeof openExternal === "function") {
      event.preventDefault();
      Reflect.apply(openExternal, openai, [{ href: link.href }]);
    } else {
      showAddress(link);
    }
  };

  const render = (): void => {
    const locale = reportLocale ?? context.locale ?? "";
    const view: RenderContext = {
      config,
      language: locale.toLowerCase().startsWith("nl") ? "nl" : "en",
      onOpenLink: openLink,
    };
    const title = text(view, "title");
    page.lang = view.language;
    document.title = card.kind === "report" ? `${title}: ${card.domain}` : title;
    root.dataset["state"] = card.kind;
    root.replaceChildren(cardView(view, card));
  };

  const show = (next: Card): void => {
    if (card.kind !== "waiting") {
      return;
    }
    card = next;
    if (next.kind === "report") {
      const path = stringOf(next.report["report_url"]) ?? "";
      reportLocale ??= /^\/(en|nl)\//u.exec(path)?.[1] ?? null;
    }
    render();
  };

  /**
   * A result without the bridge. It gives only a report or a scan state: an
   * empty placeholder there must not block the result of the bridge.
   */
  const showFallback = (result: unknown): void => {
    const parsed = parseToolResult(result);
    const next = parsed === null ? null : cardOf(parsed);
    if (next?.kind === "report" || next?.kind === "state") {
      show(next);
    }
  };

  /**
   * Reports the size of the content within the maximum size of the host. The
   * frame scrolls when the content is taller. A host can answer a size with
   * new dimensions, so the card sends a size only when it differs from the
   * last one. Without this rule, the two could loop.
   */
  const reportSize = (): void => {
    if (bridge.status() !== "connected") {
      return;
    }
    const box = document.body.getBoundingClientRect();
    const size = {
      width: Math.min(Math.ceil(box.width), context.maxWidth ?? Infinity),
      height: Math.min(Math.ceil(box.height), context.maxHeight ?? Infinity),
    };
    const key = `${size.width}x${size.height}`;
    if (key !== lastSize) {
      lastSize = key;
      bridge.notifySize(size);
    }
  };

  const applyContext = (next: HostContext): void => {
    const { locale } = context;
    // The older ChatGPT bridge can give a theme or a locale that the host context does not have.
    context = {
      ...next,
      theme: next.theme ?? context.theme,
      locale: next.locale ?? context.locale,
    };
    if (context.theme !== null) {
      page.dataset["theme"] = context.theme;
    }
    if (context.fontSans !== null) {
      page.style.setProperty("--font", context.fontSans);
    }
    page.style.maxWidth = context.maxWidth === null ? "" : `${context.maxWidth}px`;
    // A new theme changes only the styles. A new locale changes the texts.
    if (context.locale !== locale) {
      render();
    }
    reportSize();
  };

  const bridge = connectBridge({
    port,
    appInfo: { name: "IsAgentReady scorecard", version: "2.0.0" },
    displayModes: ["inline"],
    handlers: {
      onHostContext: applyContext,
      onToolInput: (args) => {
        const locale = stringOf(args["locale"])?.toLowerCase();
        if (locale === "en" || locale === "nl") {
          reportLocale = locale;
          render();
        }
      },
      onToolResult: (result) => show(cardOf(result)),
      onToolCancelled: () => show({ kind: "canceled" }),
      // Version 1 read `structuredContent` of the message or of its parameters.
      onUnknownMessage: (message) => {
        const params = fieldsOf(message["params"]);
        if (isFields(params["structuredContent"])) {
          showFallback(params);
        } else if (message["method"] === undefined) {
          showFallback(message);
        }
      },
    },
  });

  const readOpenAiGlobals = (): void => {
    if (bridge.status() === "closed") {
      return;
    }
    const openai = openaiGlobals();
    if (bridge.status() === "connecting") {
      const theme = openai["theme"];
      applyContext({
        ...context,
        theme: theme === "light" || theme === "dark" ? theme : null,
        locale: stringOf(openai["locale"]),
      });
    }
    if (isFields(openai["toolOutput"])) {
      showFallback({ structuredContent: openai["toolOutput"] });
    }
  };

  window.addEventListener("openai:set_globals", readOpenAiGlobals);
  render();
  readOpenAiGlobals();
  new ResizeObserver(reportSize).observe(document.body);
};
