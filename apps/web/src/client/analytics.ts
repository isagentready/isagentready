/**
 * Consent controls and anonymous, curated PostHog events. A port of `assets/js/analytics.mjs`
 * and `analytics-bridge.mjs` with the same events, the same consent rules and the same privacy
 * rules (docs/features/analytics.md). The client loads no external SDK and no Effect code.
 */
import {
  installRow,
  installTabSelectedEvent,
  installTool,
  snippetCopiedEvent,
  snippetId,
} from "@isagentready/ui/usage-events";
import { attempt } from "./attempt.ts";

const CONSENT_KEY = "iar:analytics-consent";
const CONSENT_VERSION = 2;
const SESSION_KEY = "iar:analytics-session";
const PENDING_KEY = "iar:analytics-scan";
const CONSENT_LIFETIME = 180 * 24 * 60 * 60 * 1000;
const SESSION_IDLE = 30 * 60 * 1000;
const SESSION_LIFETIME = 24 * 60 * 60 * 1000;
const STARTUP_EVENT_LIMIT = 32;
const ALLOWED_HOSTS = new Set(["https://eu.i.posthog.com", "https://us.i.posthog.com"]);
const REFERRERS = new Map([
  ["google.com", "google"],
  ["www.google.com", "google"],
  ["www.google.nl", "google"],
  ["www.google.co.uk", "google"],
  ["www.google.es", "google"],
  ["www.google.co.in", "google"],
  ["bing.com", "bing"],
  ["www.bing.com", "bing"],
  ["duckduckgo.com", "duckduckgo"],
  ["search.brave.com", "brave"],
  ["chatgpt.com", "chatgpt"],
  ["chat.openai.com", "chatgpt"],
  ["perplexity.ai", "perplexity"],
  ["www.perplexity.ai", "perplexity"],
  ["claude.ai", "claude"],
  ["grok.com", "grok"],
  ["www.linkedin.com", "linkedin"],
  ["linkedin.com", "linkedin"],
  ["x.com", "x"],
  ["t.co", "x"],
  ["www.reddit.com", "reddit"],
  ["www.facebook.com", "facebook"],
  ["l.facebook.com", "facebook"],
]);

type AnalyticsPage = {
  readonly path: string;
  readonly locale: string;
  readonly blog_slug?: string | undefined;
};

type ScanRequest = {
  readonly scan_id: string;
  readonly request_id: string;
  readonly result: string;
  readonly origin_type: string;
  readonly blog_slug?: string | undefined;
  /**
   * The locale of the form that started the scan. The visitor can leave that page before the
   * answer arrives, so the current page does not always have it.
   */
  readonly locale?: string | undefined;
};

type ScanResult = {
  readonly scan_id: string | undefined;
  readonly status: string | undefined;
};

/** The data attributes of the page element (`data-analytics-*`). */
type ViewData = {
  readonly analyticsPage?: string | undefined;
  /**
   * The page that the visitor sees. During a navigation it is still the old page, while
   * `analyticsPage` is already the new one. Usage events use it. Without it, the page counts.
   */
  readonly analyticsScreen?: string | undefined;
  readonly analyticsScanId?: string | undefined;
  readonly analyticsScanStatus?: string | undefined;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type Listener = (event: { readonly key?: string | null }) => void;

/** The parts of `window` that analytics uses. Tests give a fake. */
export type AnalyticsWindow = {
  readonly location: { readonly origin: string; readonly pathname: string };
  readonly navigator: {
    readonly doNotTrack?: string | null;
    readonly globalPrivacyControl?: boolean;
  };
  readonly doNotTrack?: string | null;
  readonly localStorage: StorageLike;
  readonly sessionStorage: StorageLike;
  readonly crypto: { readonly randomUUID: () => string };
  readonly Date?: { readonly now: () => number };
  readonly matchMedia: (query: string) => { readonly matches: boolean };
  readonly addEventListener: (name: "storage", listener: Listener) => void;
  readonly fetch: (url: string, init: RequestInit) => Promise<unknown>;
};

type Control = {
  hidden: boolean;
  readonly addEventListener?: (name: "click", listener: () => void) => void;
  readonly setAttribute?: (name: string, value: string) => void;
  readonly focus?: () => void;
};

/** The parts of `document` that analytics uses. */
export type AnalyticsDocument = {
  readonly referrer: string;
  readonly querySelector: (selector: string) => Control | null;
  /** The root element. The client marks it when the settings control may show. */
  readonly documentElement?: { readonly setAttribute: (name: string, value: string) => void };
  /**
   * The footer renders the settings button, and a navigation can replace the footer. So the
   * client listens for its clicks on the document.
   */
  readonly addEventListener?: (
    name: DocumentEventName,
    listener: (event: { readonly target: unknown; readonly detail?: unknown }) => void,
  ) => void;
};

/** The document events of the client: the settings click and the two usage events. */
type DocumentEventName = "click" | typeof snippetCopiedEvent | typeof installTabSelectedEvent;

const SETTINGS = "[data-analytics-settings]";

/** The settings button that a visitor clicked: the click target or an element around it. */
type Opener = { readonly isConnected?: boolean; readonly focus?: () => void };

const isOpener = (value: unknown): value is Opener => typeof value === "object" && value !== null;

/** The settings button of a click, or null when the click was elsewhere. */
const settingsOpener = (target: unknown): Opener | null => {
  if (typeof target !== "object" || target === null) {
    return null;
  }
  const closest: unknown = Reflect.get(target, "closest");
  if (typeof closest !== "function") {
    return null;
  }
  const opener: unknown = Reflect.apply(closest, target, [SETTINGS]);
  return isOpener(opener) ? opener : null;
};

type AnalyticsClientConfig = {
  readonly token: string | null | undefined;
  readonly host: string | null | undefined;
};

export type AnalyticsController = {
  readonly page: (value: AnalyticsPage | null, key?: string) => void;
  readonly requested: (value: ScanRequest) => void;
  readonly result: (value: ScanResult) => void;
  readonly view: (data: ViewData, key?: string) => void;
};

type Consent = {
  readonly choice: string;
  readonly expires: number;
  readonly version?: number | undefined;
};
type Session = {
  readonly id: string;
  readonly distinct: string;
  readonly started: number;
  readonly entry: Readonly<Record<string, string>>;
  readonly last: number;
};
type Pending = {
  readonly scan_id: string;
  readonly request_id: string;
  readonly properties: Readonly<Record<string, string>>;
  readonly expires: number;
  readonly viewed: boolean;
};

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

const asConsent = (value: unknown): Consent | null =>
  typeof field(value, "choice") === "string" && typeof field(value, "expires") === "number"
    ? {
        choice: String(field(value, "choice")),
        expires: Number(field(value, "expires")),
        version:
          typeof field(value, "version") === "number" ? Number(field(value, "version")) : undefined,
      }
    : null;

const isRecord = (value: unknown): value is Readonly<Record<string, string>> =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value).every((item) => typeof item === "string");

const asSession = (value: unknown): Session | null => {
  const entry = field(value, "entry");
  return typeof field(value, "id") === "string" &&
    typeof field(value, "distinct") === "string" &&
    typeof field(value, "started") === "number" &&
    typeof field(value, "last") === "number" &&
    isRecord(entry)
    ? {
        id: String(field(value, "id")),
        distinct: String(field(value, "distinct")),
        started: Number(field(value, "started")),
        last: Number(field(value, "last")),
        entry,
      }
    : null;
};

const asPending = (value: unknown): Pending | null => {
  const properties = field(value, "properties");
  return typeof field(value, "scan_id") === "string" &&
    typeof field(value, "request_id") === "string" &&
    typeof field(value, "expires") === "number" &&
    typeof field(value, "viewed") === "boolean" &&
    isRecord(properties)
    ? {
        scan_id: String(field(value, "scan_id")),
        request_id: String(field(value, "request_id")),
        expires: Number(field(value, "expires")),
        viewed: field(value, "viewed") === true,
        properties,
      }
    : null;
};

const asPage = (value: unknown): AnalyticsPage | null =>
  typeof field(value, "path") === "string" && typeof field(value, "locale") === "string"
    ? {
        path: String(field(value, "path")),
        locale: String(field(value, "locale")),
        blog_slug:
          typeof field(value, "blog_slug") === "string"
            ? String(field(value, "blog_slug"))
            : undefined,
      }
    : null;

/** A scan request counts when the scan was accepted from the home, blog or about page. */
const acceptsRequest = (value: ScanRequest): boolean =>
  ["created", "active", "cooldown"].includes(value.result) &&
  ["home", "blog", "about"].includes(value.origin_type);

/** The properties of a scan request. A blog request keeps a slug that has only safe characters. */
const requestProperties = (
  value: ScanRequest,
  locale: string,
): Readonly<Record<string, string>> => {
  const slug = value.origin_type === "blog" ? (value.blog_slug ?? "") : "";
  return {
    result: value.result,
    origin_type: value.origin_type,
    locale,
    ...(/^[a-z0-9-]+$/.test(slug) ? { blog_slug: slug } : {}),
  };
};

const finished = (value: ScanResult): boolean =>
  ["completed", "failed", "canceled"].includes(value.status ?? "");

/** The pending request of this tab waits for the result of this scan, one time. */
const awaitsResult = (pending: Pending, value: ScanResult, time: number): boolean =>
  !pending.viewed && pending.expires > time && pending.scan_id === value.scan_id;

const resultEvent = (value: ScanResult): string =>
  value.status === "completed" ? "Scan completed viewed" : "Scan failed viewed";

const disabled: AnalyticsController = {
  view: () => undefined,
  page: () => undefined,
  requested: () => undefined,
  result: () => undefined,
};

/** Callback notified whenever diagnostics consent changes, paired with a live recheck function. */
type ConsentChangeHandler = (permitted: boolean, isCurrentlyPermitted: () => boolean) => void;

const shouldShowConsentBanner = (
  consent: Consent | null,
  currentTime: number,
  requireCurrentVersion: boolean,
): boolean =>
  consent === null ||
  consent.expires <= currentTime ||
  (requireCurrentVersion && consent.choice === "allow" && consent.version !== CONSENT_VERSION);

/** Installs the consent controls and returns the event controller. */
export const installAnalytics = (
  config: AnalyticsClientConfig | null,
  win: AnalyticsWindow,
  doc: AnalyticsDocument,
  onConsentChange?: ConsentChangeHandler,
): AnalyticsController => {
  const token = config?.token;
  const host = config?.host;
  const hasPostHog =
    typeof token === "string" &&
    token !== "" &&
    typeof host === "string" &&
    ALLOWED_HOSTS.has(host);
  if (!hasPostHog && onConsentChange === undefined) {
    return disabled;
  }
  const local = attempt(() => win.localStorage);
  const tab = attempt(() => win.sessionStorage);
  const banner = doc.querySelector("[data-analytics-consent]");
  let page: AnalyticsPage | null = null;
  // The visible page of the usage events. `undefined` means: the same as `page`.
  let screen: AnalyticsPage | null | undefined = undefined;
  let lastPage: string | null = null;
  let pageKey: string | null = null;
  let denied = false;
  // The settings button that opened the banner. After a choice the focus goes back to it, but
  // only while it is still in the document: a navigation can replace the footer, and a focus on
  // the new button would scroll the page to the footer.
  let opener: Opener | null = null;
  const now = (): number => (win.Date ?? Date).now();

  const read = (store: StorageLike | null, key: string): unknown =>
    attempt((): unknown => JSON.parse(store?.getItem(key) ?? "null"));
  const write = (store: StorageLike | null, key: string, value: unknown): boolean =>
    attempt(() => {
      if (store === null) {
        return false;
      }
      store.setItem(key, JSON.stringify(value));
      return true;
    }) === true;
  const remove = (store: StorageLike | null, keys: ReadonlyArray<string>): void => {
    attempt(() => keys.forEach((key) => store?.removeItem(key)));
  };
  const blocked = (): boolean =>
    win.navigator.globalPrivacyControl === true ||
    win.navigator.doNotTrack === "1" ||
    win.doNotTrack === "1";
  const permitted = (): boolean => {
    const consent = asConsent(read(local, CONSENT_KEY));
    return !denied && !blocked() && consent?.choice === "allow" && consent.expires > now();
  };
  const diagnosticsPermitted = (): boolean => {
    const consent = asConsent(read(local, CONSENT_KEY));
    return (
      !denied &&
      !blocked() &&
      consent?.choice === "allow" &&
      consent.expires > now() &&
      consent.version === CONSENT_VERSION
    );
  };
  const entrySource = (): Readonly<Record<string, string>> => {
    const url = URL.canParse(doc.referrer) ? new URL(doc.referrer) : null;
    if (url === null || url.origin === win.location.origin) {
      return { traffic_source: "direct" };
    }
    const source = REFERRERS.get(url.hostname);
    if (source === undefined) {
      return { traffic_source: "other" };
    }
    const domain = url.hostname.replace(/^www\./, "");
    return { traffic_source: source, $referring_domain: domain, $referrer: `https://${domain}/` };
  };
  const session = (): Session | null => {
    const stored = asSession(read(tab, SESSION_KEY));
    const time = now();
    const fresh = (): Session => {
      const hex = time.toString(16).padStart(12, "0");
      const random = win.crypto.randomUUID();
      return {
        id: `${hex.slice(0, 8)}-${hex.slice(8)}-7${random.slice(15)}`,
        distinct: win.crypto.randomUUID(),
        started: time,
        entry: entrySource(),
        last: time,
      };
    };
    const current =
      stored === null ||
      time - stored.last >= SESSION_IDLE ||
      time - stored.started >= SESSION_LIFETIME
        ? fresh()
        : stored;
    const value = { ...current, last: time };
    return write(tab, SESSION_KEY, value) ? value : null;
  };
  const capture = (event: string, properties: Readonly<Record<string, string>>): boolean => {
    if (!hasPostHog || !permitted()) {
      return false;
    }
    const visit = session();
    if (visit === null) {
      return false;
    }
    const body = {
      api_key: token,
      distinct_id: visit.distinct,
      event,
      uuid: win.crypto.randomUUID(),
      timestamp: new Date(now()).toISOString(),
      properties: {
        locale: page?.locale ?? "en",
        $device_type: win.matchMedia("(pointer: coarse)").matches ? "Mobile" : "Desktop",
        ...properties,
        ...visit.entry,
        $session_id: visit.id,
        $process_person_profile: false,
        $geoip_disable: true,
      },
    };
    // A blocked analytics endpoint must never interrupt scanning or navigation.
    void win
      .fetch(`${host}/i/v0/e/`, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "Content-Type": "text/plain" },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        keepalive: true,
      })
      .catch(() => undefined);
    return true;
  };
  const pageview = (): void => {
    if (page === null || pageKey === lastPage) {
      return;
    }
    if (
      capture("$pageview", {
        $current_url: win.location.origin + page.path,
        $pathname: page.path,
        locale: page.locale,
      })
    ) {
      lastPage = pageKey;
    }
  };
  /**
   * A usage event of a public page. The properties come from an allow list: a known snippet id or
   * tool, the install row, the sanitized page path and the locale. A private page has no `page`, so it sends nothing.
   */
  const usage = (event: string, properties: Readonly<Record<string, string | undefined>>): void => {
    const visible = screen === undefined ? page : screen;
    if (visible === null) {
      return;
    }
    const defined = Object.entries(properties).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    );
    capture(event, {
      ...Object.fromEntries(defined),
      $pathname: visible.path,
      locale: visible.locale,
    });
  };
  const show = (visible: boolean): void => {
    if (banner !== null) {
      banner.hidden = !visible;
    }
    doc.querySelector(SETTINGS)?.setAttribute?.("aria-expanded", String(visible));
  };
  const choose = (choice: "allow" | "decline"): void => {
    const saved = write(local, CONSENT_KEY, {
      choice,
      expires: now() + CONSENT_LIFETIME,
      version: CONSENT_VERSION,
    });
    // Withdrawal must take effect even if the browser refuses to update an old permission.
    denied = choice === "decline" || !saved;
    if (choice === "decline" && !saved) {
      remove(local, [CONSENT_KEY]);
    }
    if (choice === "decline") {
      remove(tab, [SESSION_KEY, PENDING_KEY]);
      lastPage = null;
    }
    show(false);
    if (opener?.isConnected === true) {
      opener.focus?.();
    }
    opener = null;
    onConsentChange?.(diagnosticsPermitted(), diagnosticsPermitted);
    pageview();
  };
  doc.querySelector("[data-analytics-allow]")?.addEventListener?.("click", () => choose("allow"));
  doc
    .querySelector("[data-analytics-decline]")
    ?.addEventListener?.("click", () => choose("decline"));
  doc.addEventListener?.("click", (event) => {
    const clicked = settingsOpener(event.target);
    if (clicked !== null) {
      opener = clicked;
      show(true);
      // The banner can cover the settings button, so the focus moves to the banner.
      banner?.focus?.();
    }
  });
  doc.addEventListener?.(snippetCopiedEvent, (event) => {
    const snippet = snippetId(field(event.detail, "snippet"));
    if (snippet !== undefined) {
      usage("snippet_copied", { snippet, row: installRow(field(event.detail, "row")) });
    }
  });
  doc.addEventListener?.(installTabSelectedEvent, (event) => {
    const tool = installTool(field(event.detail, "tool"));
    const row = installRow(field(event.detail, "row"));
    if (tool !== undefined && row !== undefined) {
      usage("install_tab_selected", { tool, row });
    }
  });
  if (!blocked()) {
    // `apps/web/src/styles.css` shows the settings button of the footer with this mark.
    doc.documentElement?.setAttribute("data-analytics-controls", "");
  }
  const consent = asConsent(read(local, CONSENT_KEY));
  show(!blocked() && shouldShowConsentBanner(consent, now(), onConsentChange !== undefined));
  onConsentChange?.(diagnosticsPermitted(), diagnosticsPermitted);
  win.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== CONSENT_KEY) {
      return;
    }
    onConsentChange?.(diagnosticsPermitted(), diagnosticsPermitted);
    if (permitted()) {
      return;
    }
    remove(tab, [SESSION_KEY, PENDING_KEY]);
    lastPage = null;
  });

  const controller: Omit<AnalyticsController, "view"> = {
    page: (value, key = win.location.pathname) => {
      page = value;
      pageKey = key;
      if (page === null) {
        lastPage = null;
      }
      pageview();
    },
    requested: (value) => {
      if (!acceptsRequest(value) || !permitted()) {
        return;
      }
      const properties = requestProperties(value, value.locale ?? page?.locale ?? "en");
      if (asPending(read(tab, PENDING_KEY))?.request_id === value.request_id) {
        return;
      }
      if (capture("Scan requested", properties)) {
        write(tab, PENDING_KEY, {
          scan_id: value.scan_id,
          request_id: value.request_id,
          properties,
          expires: now() + SESSION_IDLE,
          viewed: false,
        });
      }
    },
    result: (value) => {
      const pending = permitted() && finished(value) ? asPending(read(tab, PENDING_KEY)) : null;
      if (pending === null || !awaitsResult(pending, value, now())) {
        return;
      }
      if (capture(resultEvent(value), pending.properties)) {
        write(tab, PENDING_KEY, { ...pending, viewed: true });
      }
    },
  };
  return {
    ...controller,
    view: (data, key) => {
      const value =
        data.analyticsPage === undefined || data.analyticsPage === "" ? "null" : data.analyticsPage;
      controller.page(asPage(attempt((): unknown => JSON.parse(value))), key);
      const visible = data.analyticsScreen;
      screen =
        visible === undefined || visible === ""
          ? undefined
          : asPage(attempt((): unknown => JSON.parse(visible)));
      controller.result({ scan_id: data.analyticsScanId, status: data.analyticsScanStatus });
    },
  };
};

type Method = "view" | "requested";

/** Keeps a bounded sequence of startup events while the optional client loads. */
export const createAnalyticsBridge = (
  loading: Promise<AnalyticsController | null>,
): ((method: Method, ...args: ReadonlyArray<unknown>) => void) => {
  const ready = loading.catch((): null => null);
  let pending = 0;
  return (method, ...args) => {
    if (pending === STARTUP_EVENT_LIMIT) {
      return;
    }
    pending += 1;
    void ready.then((client) => {
      pending -= 1;
      if (client === null) {
        return;
      }
      if (method === "view") {
        const [data, key] = args;
        client.view(isViewData(data) ? data : {}, typeof key === "string" ? key : undefined);
      } else {
        const [value] = args;
        if (isScanRequest(value)) {
          client.requested(value);
        }
      }
    });
  };
};

const isViewData = (value: unknown): value is ViewData =>
  typeof value === "object" && value !== null;

const isScanRequest = (value: unknown): value is ScanRequest =>
  typeof field(value, "scan_id") === "string" &&
  typeof field(value, "request_id") === "string" &&
  typeof field(value, "result") === "string" &&
  typeof field(value, "origin_type") === "string" &&
  ["string", "undefined"].includes(typeof field(value, "locale"));
