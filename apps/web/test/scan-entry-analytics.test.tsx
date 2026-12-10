// @vitest-environment happy-dom
/**
 * Tests the `Scan requested` event of the scan form. The test installs the real analytics client
 * with consent and spies on its requests. An accepted scan sends one event with the locale of the
 * page that started the scan. The event holds no scanned domain.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { AnalyticsPageElement, type ScanOrigin } from "../src/shell/analytics.tsx";
import { ScanEntryForm } from "../src/slots/scan-entry.tsx";

const navigateMock = vi.fn<() => Promise<void>>(() => Promise.resolve());

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
  useRouter: () => ({ invalidate: () => Promise.resolve() }),
}));

type Start =
  | {
      readonly kind: "started";
      readonly domain: string;
      readonly scanId: string;
      readonly created: boolean;
    }
  | { readonly kind: "cooldown"; readonly domain: string; readonly scanId: string | null }
  | { readonly kind: "invalid"; readonly message: string };

const startScanMock =
  vi.fn<(input: { readonly data: { readonly url: string } }) => Promise<Start>>();

vi.mock("../src/pages/scan/server-functions.ts", () => ({
  checkScanUrl: () => Promise.resolve({ ok: true, data: { ok: true, message: null } }),
  startScan: (input: { readonly data: { readonly url: string } }) => startScanMock(input),
}));

const config = { token: "phc_public_client_key", host: "https://eu.i.posthog.com" };

/** The events that the client sent to PostHog. */
const sentEvents = (
  spy: ReturnType<typeof vi.fn<typeof fetch>>,
): ReadonlyArray<{ readonly event: string; readonly properties: Record<string, unknown> }> =>
  spy.mock.calls.map(([, init]) => JSON.parse(typeof init?.body === "string" ? init.body : "{}"));

let renders = 0;

const flush = async (): Promise<void> => {
  for (let round = 0; round < 6; round += 1) {
    await Promise.resolve();
  }
};

describe("the Scan requested event of the scan form", () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    window.localStorage.setItem(
      "iar:analytics-consent",
      JSON.stringify({ choice: "allow", expires: Date.now() + 60_000 }),
    );
    window.sessionStorage.clear();
    fetchSpy = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null)));
    vi.spyOn(window, "fetch").mockImplementation(fetchSpy);
    navigateMock.mockClear();
    startScanMock.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  const submit = async (locale: string, origin: ScanOrigin | undefined): Promise<void> => {
    // The client is one per page and counts a page view once per key. Each render is a new view.
    renders += 1;
    window.history.replaceState({}, "", `/${locale}/about`);
    await act(async () => {
      root.render(
        <>
          <AnalyticsPageElement
            config={config}
            page={{ path: `/${locale}/about`, locale }}
            pageKey={`render-${renders}`}
          />
          <ScanEntryForm
            locale={locale}
            value="example.org"
            placeholder="URL"
            buttonText="Scan"
            origin={origin}
          />
        </>,
      );
      await flush();
    });
    await act(async () => {
      container
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
    });
  };

  it("sends one event with the locale of the Dutch About page and no domain", async () => {
    startScanMock.mockResolvedValue({
      kind: "started",
      domain: "example.org",
      scanId: "scan-1",
      created: true,
    });
    await submit("nl", { type: "about" });

    const requested = sentEvents(fetchSpy).filter((sent) => sent.event === "Scan requested");
    expect(requested).toHaveLength(1);
    expect(requested[0]?.properties).toMatchObject({
      result: "created",
      origin_type: "about",
      locale: "nl",
    });
    expect(JSON.stringify(requested[0])).not.toContain("example.org");
    expect(navigateMock).toHaveBeenCalledWith({ href: "/nl/scan/example.org" });
    const pending = JSON.parse(window.sessionStorage.getItem("iar:analytics-scan") ?? "null");
    expect(pending).toMatchObject({ scan_id: "scan-1" });
  });

  it("names an active scan and a scan in the cooldown, and keeps a safe blog slug", async () => {
    startScanMock.mockResolvedValue({
      kind: "started",
      domain: "example.org",
      scanId: "scan-2",
      created: false,
    });
    await submit("en", { type: "home" });
    startScanMock.mockResolvedValue({ kind: "cooldown", domain: "example.org", scanId: "scan-3" });
    await submit("en", { type: "blog", slug: "what-is-webmcp" });

    const requested = sentEvents(fetchSpy).filter((sent) => sent.event === "Scan requested");
    expect(requested.map((sent) => sent.properties)).toMatchObject([
      { result: "active", origin_type: "home", locale: "en" },
      { result: "cooldown", origin_type: "blog", blog_slug: "what-is-webmcp", locale: "en" },
    ]);
  });

  it("sends no event for a refused URL or a form without an origin", async () => {
    startScanMock.mockResolvedValue({ kind: "invalid", message: "Please enter a URL" });
    await submit("en", { type: "home" });
    startScanMock.mockResolvedValue({
      kind: "started",
      domain: "example.org",
      scanId: "scan-4",
      created: true,
    });
    await submit("en", undefined);

    // The spy works: the client sent the page view.
    expect(sentEvents(fetchSpy).map((sent) => sent.event)).toContain("$pageview");
    expect(sentEvents(fetchSpy).filter((sent) => sent.event === "Scan requested")).toEqual([]);
  });

  it("keeps the locale of the form when the visitor leaves the page before the answer", async () => {
    let answer: (start: Start) => void = () => undefined;
    startScanMock.mockReturnValue(
      new Promise<Start>((resolve) => {
        answer = resolve;
      }),
    );
    await submit("nl", { type: "about" });
    // The visitor opens a page without analytics metadata while the scan request runs.
    renders += 1;
    await act(async () => {
      root.render(
        <>
          <AnalyticsPageElement config={config} page={null} pageKey={`render-${renders}`} />
          <ScanEntryForm
            locale="nl"
            value="example.org"
            placeholder="URL"
            buttonText="Scan"
            origin={{ type: "about" }}
          />
        </>,
      );
      await flush();
    });
    await act(async () => {
      answer({ kind: "started", domain: "example.org", scanId: "scan-5", created: true });
      await flush();
    });

    const requested = sentEvents(fetchSpy).filter((sent) => sent.event === "Scan requested");
    expect(requested.map((sent) => sent.properties["locale"])).toEqual(["nl"]);
  });

  it("opens the report when the browser cannot make a request ID", async () => {
    window.localStorage.clear();
    // A browser throws here outside a secure context. A parse error is the same kind of throw.
    vi.spyOn(window.crypto, "randomUUID").mockImplementation(() => JSON.parse("{"));
    startScanMock.mockResolvedValue({
      kind: "started",
      domain: "example.org",
      scanId: "scan-6",
      created: true,
    });
    await submit("en", { type: "home" });

    expect(navigateMock).toHaveBeenCalledWith({ href: "/en/scan/example.org" });
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(
      false,
    );
  });
});
