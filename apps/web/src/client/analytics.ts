/**
 * Consent controls and anonymous, curated PostHog events. A port of `assets/js/analytics.mjs`
 * and `analytics-bridge.mjs` with the same events, the same consent rules and the same privacy
 * rules (docs/features/analytics.md). The client loads no external SDK and no Effect code.
 */
import { attempt } from "./attempt.ts";

const CONSENT_KEY = "iar:analytics-consent";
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
};

type ScanResult = {
  readonly scan_id: string | undefined;
  readonly status: string | undefined;
};

/** The data attributes of the page element (`data-analytics-*`). */
type ViewData = {
  readonly analyticsPage?: string | undefined;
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

type Consent = { readonly choice: string; readonly expires: number };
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
    ? { choice: String(field(value, "choice")), expires: Number(field(value, "expires")) }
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

/** Installs the consent controls and returns the event controller. */
export const installAnalytics = (
  config: AnalyticsClientConfig | null,
  win: AnalyticsWindow,
  doc: AnalyticsDocument,
): AnalyticsController => {
  const token = config?.token;
  const host = config?.host;
  if (
    typeof token !== "string" ||
    token === "" ||
    typeof host !== "string" ||
    !ALLOWED_HOSTS.has(host)
  ) {
    return disabled;
  }
  const local = attempt(() => win.localStorage);
  const tab = attempt(() => win.sessionStorage);
  const banner = doc.querySelector("[data-analytics-consent]");
  const settings = doc.querySelector("[data-analytics-settings]");
  let page: AnalyticsPage | null = null;
  let lastPage: string | null = null;
  let pageKey: string | null = null;
  let denied = false;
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
    if (!permitted()) {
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
  const show = (visible: boolean): void => {
    if (banner !== null) {
      banner.hidden = !visible;
    }
    settings?.setAttribute?.("aria-expanded", String(visible));
  };
  const choose = (choice: "allow" | "decline"): void => {
    const saved = write(local, CONSENT_KEY, { choice, expires: now() + CONSENT_LIFETIME });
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
    settings?.focus?.();
    pageview();
  };
  doc.querySelector("[data-analytics-allow]")?.addEventListener?.("click", () => choose("allow"));
  doc
    .querySelector("[data-analytics-decline]")
    ?.addEventListener?.("click", () => choose("decline"));
  settings?.addEventListener?.("click", () => show(true));
  if (settings !== null) {
    settings.hidden = blocked();
  }
  const consent = asConsent(read(local, CONSENT_KEY));
  show(!blocked() && (consent === null || consent.expires <= now()));
  win.addEventListener("storage", (event) => {
    if (event.key !== CONSENT_KEY || permitted()) {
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
      const properties = requestProperties(value, page?.locale ?? "en");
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
  typeof field(value, "origin_type") === "string";
