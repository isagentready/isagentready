/**
 * The outcome import panel of the monitoring settings: the upload post
 * against a fake API Worker, its bounds, and the states of the panel.
 */
import type { MonitoringView, OutcomeImport } from "@isagentready/monitoring-page/model";
import { renderToString } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { MonitoringPage } from "../src/pages/monitoring/page.tsx";
import { outcomeDate } from "../src/pages/monitoring/outcome-imports.tsx";
import type { ApiFetcher } from "../src/server/internal-api.ts";
import { NOTICE_COOKIE, safeRedirect, SESSION_COOKIE } from "../src/server/monitoring.ts";
import {
  discardDeadlineMs,
  outcomeBodyLimit,
  outcomeImportPost,
  outcomeImportTarget,
  type OutcomeImportTarget,
} from "../src/server/monitoring-outcomes.ts";
import { handleRequest, type PipelineDependencies } from "../src/shell/pipeline.ts";

const origin = "https://isagentready.com";
const siteId = "4f1c2b9e-0d3a-4c5b-9e8f-1a2b3c4d5e6f";
const sessionValue = "iar_session_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const panel = `/en/monitoring/${siteId}?tab=settings#outcome-imports`;
const MIB = 1024 * 1024;

interface Seen {
  readonly url: URL;
  readonly headers: Headers;
  readonly body: Uint8Array;
}

const allowed = () =>
  Response.json({ redirect: null, notice: null, session: { _tag: "Keep" }, form: null });

/**
 * A fake API Worker. It answers the access check (`check=1`) with `check`
 * and records each import call, which it answers with `reply`.
 */
const fakeApi = (reply: () => Response, check: () => Response = allowed) => {
  const seen: Array<Seen> = [];
  const checks: Array<URL> = [];
  const api: ApiFetcher = {
    fetch: async (request) => {
      const url = new URL(request.url);
      if (url.searchParams.get("check") === "1") {
        checks.push(url);
        return check();
      }
      seen.push({
        url,
        headers: request.headers,
        body: new Uint8Array(await request.arrayBuffer()),
      });
      return reply();
    },
  };
  return { api, seen, checks };
};

const imported =
  (key = "outcome_imported_search_console") =>
  () =>
    Response.json({
      redirect: panel,
      notice: { kind: "status", key },
      session: { _tag: "Keep" },
      form: null,
    });

const csv = (name: string, text: string): File => new File([text], name, { type: "text/csv" });

const uploadRequest = (
  kind: "search-console" | "crawler-log",
  form: FormData,
  headers: Record<string, string> = {},
): Request =>
  // The request sets the multipart `content-type` with its boundary from the form.
  new Request(`${origin}/en/monitoring/${siteId}/outcome-imports/${kind}`, {
    method: "POST",
    headers: {
      origin,
      "sec-fetch-site": "same-origin",
      cookie: `${SESSION_COOKIE}=${sessionValue}`,
      ...headers,
    },
    body: form,
  });

/** A Search Console post with a streamed body that records a read to its end. */
const streamedUpload = (
  headers: Record<string, string> = {},
): { readonly request: Request; readonly drained: () => boolean } => {
  const boundary = "upload-boundary";
  const chunks = [
    `--${boundary}\r\nContent-Disposition: form-data; name="search_console_dates"; filename="Dates.csv"\r\n\r\na\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="search_console_filters"; filename="Filters.csv"\r\n\r\nb\r\n`,
    `--${boundary}--\r\n`,
  ];
  const encoder = new TextEncoder();
  let ended = false;
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const chunk = chunks.shift();
      if (chunk === undefined) {
        ended = true;
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(chunk));
    },
  });
  const init: RequestInit & { readonly duplex: "half" } = {
    method: "POST",
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`,
      origin,
      "sec-fetch-site": "same-origin",
      cookie: `${SESSION_COOKIE}=${sessionValue}`,
      ...headers,
    },
    body,
    duplex: "half",
  };
  return {
    request: new Request(`${origin}/en/monitoring/${siteId}/outcome-imports/search-console`, init),
    drained: () => ended,
  };
};

/**
 * A Search Console post without `content-length` whose body never ends. It sends chunks of
 * 64 KiB, or it stalls after the first chunk. It records the bytes read and a cancel.
 */
const endlessUpload = (
  behavior: "flood" | "stall",
  headers: Record<string, string> = {},
): {
  readonly request: Request;
  readonly read: () => number;
  readonly cancelled: () => boolean;
} => {
  const chunk = new Uint8Array(64 * 1024);
  let read = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      if (behavior === "stall" && read > 0) {
        return new Promise<void>(() => undefined);
      }
      read += chunk.length;
      controller.enqueue(chunk);
      // A pause per chunk, as a network gives, lets timers run.
      return new Promise<void>((resume) => setTimeout(resume, 0));
    },
    cancel: () => {
      cancelled = true;
      // In workerd, a stalled client body does not settle a cancel. The abort of a pipe from it
      // then never settles either.
      return behavior === "stall" ? new Promise<void>(() => undefined) : undefined;
    },
  });
  const init: RequestInit & { readonly duplex: "half" } = {
    method: "POST",
    headers: {
      "content-type": "multipart/form-data; boundary=x",
      origin,
      "sec-fetch-site": "same-origin",
      cookie: `${SESSION_COOKIE}=${sessionValue}`,
      ...headers,
    },
    body,
    duplex: "half",
  };
  return {
    request: new Request(`${origin}/en/monitoring/${siteId}/outcome-imports/search-console`, init),
    read: () => read,
    cancelled: () => cancelled,
  };
};

const searchConsoleForm = (dates: File, filters: File): FormData => {
  const form = new FormData();
  form.append("search_console_dates", dates);
  form.append("search_console_filters", filters);
  return form;
};

const target = (kind: "search-console" | "crawler-log") =>
  ({
    locale: "en",
    siteId,
    kind: kind === "crawler-log" ? "crawler_log" : "search_console",
  }) satisfies OutcomeImportTarget;

const noticeOf = (response: Response): string =>
  response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(`${NOTICE_COOKIE}=`))
    ?.split(";")[0]
    ?.split("=")[1] ?? "";

describe("an outcome import post", () => {
  it("finds the site and the kind of an import path, and nothing else", () => {
    expect(outcomeImportTarget(`/nl/monitoring/${siteId}/outcome-imports/crawler-log`)).toEqual({
      locale: "nl",
      siteId,
      kind: "crawler_log",
    });
    expect(outcomeImportTarget(`/de/monitoring/${siteId}/outcome-imports/crawler-log`)).toBeNull();
    expect(outcomeImportTarget(`/en/monitoring/x/outcome-imports/crawler-log`)).toBeNull();
    expect(outcomeImportTarget(`/en/monitoring/${siteId}/outcome-imports/other`)).toBeNull();
  });

  it("sends the two Search Console exports as one envelope and redirects to the panel", async () => {
    const { api, seen } = fakeApi(imported());
    const dates = "Date,Clicks\n2026-07-01,2\n";
    const filters = "Filter,Value\nSearch type,Web\n";
    const response = await outcomeImportPost(
      api,
      uploadRequest(
        "search-console",
        searchConsoleForm(csv("Dates.csv", dates), csv("Filters.csv", filters)),
        { "cf-connecting-ip": "203.0.113.4" },
      ),
      target("search-console"),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(panel);
    expect(noticeOf(response)).toBe("status.outcome_imported_search_console");
    expect(seen[0]?.url.pathname).toBe("/internal/web/monitoring/outcome-import");
    expect(Object.fromEntries(seen[0]?.url.searchParams ?? [])).toEqual({
      siteId,
      kind: "search_console",
      locale: "en",
    });
    expect(seen[0]?.headers.get("x-monitoring-session-token")).toBe(sessionValue);
    // The platform does not redact the earlier name.
    expect(seen[0]?.headers.has("x-monitoring-session")).toBe(false);
    expect(seen[0]?.headers.get("cf-connecting-ip")).toBe("203.0.113.4");
    expect(new TextDecoder().decode(seen[0]?.body)).toBe(
      `IARSC1\n${dates.length}\n${dates}${filters}`,
    );
  });

  it("sends the bytes of a crawler log as CSV", async () => {
    const { api, seen } = fakeApi(imported("outcome_imported_crawler_log"));
    const form = new FormData();
    form.append("crawler_log", csv("access.csv", "timestamp,ip\n"));
    const response = await outcomeImportPost(
      api,
      uploadRequest("crawler-log", form),
      target("crawler-log"),
    );
    expect(noticeOf(response)).toBe("status.outcome_imported_crawler_log");
    expect(seen[0]?.headers.get("content-type")).toBe("text/csv");
    expect(new TextDecoder().decode(seen[0]?.body)).toBe("timestamp,ip\n");
  });

  it("answers a missing, wrong or too large file with the messages of Phoenix, without a call", async () => {
    const { api, seen } = fakeApi(imported());
    const post = async (kind: "search-console" | "crawler-log", form: FormData) =>
      noticeOf(await outcomeImportPost(api, uploadRequest(kind, form), target(kind)));
    const onlyDates = new FormData();
    onlyDates.append("search_console_dates", csv("Dates.csv", "x"));
    expect(await post("search-console", onlyDates)).toBe("alert.outcome_error_missing_files");
    expect(await post("crawler-log", new FormData())).toBe("alert.outcome_error_missing_file");
    const text = new FormData();
    text.append("crawler_log", new File(["x"], "access.log"));
    expect(await post("crawler-log", text)).toBe("alert.outcome_upload_not_accepted");
    const two = new FormData();
    two.append("crawler_log", csv("a.csv", "x"));
    two.append("crawler_log", csv("b.csv", "y"));
    expect(await post("crawler-log", two)).toBe("alert.outcome_upload_too_many_files");
    const large = searchConsoleForm(
      csv("Dates.csv", "x".repeat(2 * MIB + 1)),
      csv("Filters.csv", "y"),
    );
    expect(await post("search-console", large)).toBe("alert.outcome_upload_too_large");
    expect(seen).toEqual([]);
  });

  it("stops at the bound of the kind, also when the body declares no size", async () => {
    const { api, seen } = fakeApi(imported());
    const declared = uploadRequest("search-console", new FormData(), {
      "content-length": String(outcomeBodyLimit("search_console") + 1),
    });
    expect(noticeOf(await outcomeImportPost(api, declared, target("search-console")))).toBe(
      "alert.outcome_error_file_too_large",
    );
    // A body without `content-length`: the read stops at the bound.
    const chunked = new Request(
      `${origin}/en/monitoring/${siteId}/outcome-imports/search-console`,
      {
        method: "POST",
        headers: {
          "content-type": "multipart/form-data; boundary=x",
          origin,
          "sec-fetch-site": "same-origin",
          cookie: `${SESSION_COOKIE}=${sessionValue}`,
        },
        body: new Blob([new Uint8Array(outcomeBodyLimit("search_console") + 1)]),
      },
    );
    expect(chunked.headers.get("content-length")).toBeNull();
    expect(noticeOf(await outcomeImportPost(api, chunked, target("search-console")))).toBe(
      "alert.outcome_error_file_too_large",
    );
    expect(seen).toEqual([]);
  });

  it("refuses a post from another site and maps a failed or limited call", async () => {
    const form = () => searchConsoleForm(csv("Dates.csv", "a"), csv("Filters.csv", "b"));
    const foreign = await outcomeImportPost(
      fakeApi(imported()).api,
      uploadRequest("search-console", form(), {
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      }),
      target("search-console"),
    );
    expect(foreign.status).toBe(403);
    const limited = await outcomeImportPost(
      fakeApi(() => new Response(null, { status: 429 })).api,
      uploadRequest("search-console", form()),
      target("search-console"),
    );
    expect(noticeOf(limited)).toBe("alert.outcome_error_rate_limited");
    const failed = await outcomeImportPost(
      fakeApi(() => new Response(null, { status: 503 })).api,
      uploadRequest("search-console", form()),
      target("search-console"),
    );
    expect(noticeOf(failed)).toBe("alert.outcome_error_failed");
    expect(failed.headers.get("location")).toBe(panel);
  });

  it("uses no upload without a session or without access", async () => {
    const anonymous = fakeApi(imported());
    const noSession = streamedUpload({ cookie: "" });
    const answer = await outcomeImportPost(
      anonymous.api,
      noSession.request,
      target("search-console"),
    );
    expect(answer.headers.get("location")).toBe(`/en/monitoring/${siteId}`);
    expect(noticeOf(answer)).toBe("alert.access_not_verified");
    expect([anonymous.checks, anonymous.seen]).toEqual([[], []]);
    const lockedAnswer = () =>
      Response.json({
        redirect: `/en/monitoring/${siteId}`,
        notice: { kind: "alert", key: "access_not_verified" },
        session: { _tag: "Keep" },
        form: null,
      });
    const stranger = fakeApi(imported(), lockedAnswer);
    const refused = await outcomeImportPost(
      stranger.api,
      streamedUpload().request,
      target("search-console"),
    );
    expect(noticeOf(refused)).toBe("alert.access_not_verified");
    expect(stranger.checks).toHaveLength(1);
    expect(stranger.seen).toEqual([]);
  });

  // workerd closes the connection when the answer leaves before the body is
  // read. A client that still sends the body then loses the answer.
  it("reads to the end and drops the upload of an early answer", async () => {
    const posts = [
      { api: fakeApi(imported()).api, headers: { cookie: "" } },
      {
        api: fakeApi(imported()).api,
        headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      },
      {
        api: fakeApi(imported(), () => new Response(null, { status: 503 })).api,
        headers: {},
      },
    ];
    for (const post of posts) {
      const upload = streamedUpload(post.headers);
      await outcomeImportPost(post.api, upload.request, target("search-console"));
      expect(upload.drained()).toBe(true);
    }
  });

  it("does not read an early answer upload that declares more than the bound", async () => {
    const upload = streamedUpload({
      cookie: "",
      "content-length": String(outcomeBodyLimit("search_console") + 1),
    });
    await outcomeImportPost(fakeApi(imported()).api, upload.request, target("search-console"));
    expect(upload.request.bodyUsed).toBe(false);
  });

  it("stops the read of an early answer upload at the bound and cancels the rest", async () => {
    const upload = endlessUpload("flood", { cookie: "" });
    const answer = await outcomeImportPost(
      fakeApi(imported()).api,
      upload.request,
      target("search-console"),
    );
    expect(noticeOf(answer)).toBe("alert.access_not_verified");
    expect(upload.read()).toBeLessThanOrEqual(outcomeBodyLimit("search_console") + 128 * 1024);
    expect(upload.cancelled()).toBe(true);
  });

  it("answers a stalled early answer upload after the discard deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const upload = endlessUpload("stall", { cookie: "" });
    let answer: Response | null = null;
    const pending = outcomeImportPost(
      fakeApi(imported()).api,
      upload.request,
      target("search-console"),
    ).then((response) => {
      answer = response;
    });
    await vi.advanceTimersByTimeAsync(discardDeadlineMs - 1);
    expect(answer).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(answer === null ? "" : noticeOf(answer)).toBe("alert.access_not_verified");
    expect(upload.cancelled()).toBe(true);
  });

  it("reads to the end and drops an upload with another content type", async () => {
    const upload = streamedUpload({ "content-type": "text/plain" });
    const answer = await outcomeImportPost(
      fakeApi(imported()).api,
      upload.request,
      target("search-console"),
    );
    expect(noticeOf(answer)).toBe("alert.outcome_error_failed");
    expect(upload.drained()).toBe(true);
  });

  it("answers an empty export with the message of an invalid file", async () => {
    const { api, seen } = fakeApi(imported());
    const empty = searchConsoleForm(csv("Dates.csv", ""), csv("Filters.csv", "b"));
    const answer = await outcomeImportPost(
      api,
      uploadRequest("search-console", empty),
      target("search-console"),
    );
    expect(noticeOf(answer)).toBe("alert.outcome_error_invalid_file");
    expect(seen).toEqual([]);
  });

  it("passes the router bound of 1 MiB for an import path only", async () => {
    const { api, seen } = fakeApi(imported("outcome_imported_crawler_log"));
    const dependencies: PipelineDependencies = {
      env: {},
      start: async () => new Response("page"),
      api: async () => new Response(null, { status: 404 }),
      internal: api,
      route: () => ({ kind: "none", methods: new Set() }),
    };
    const form = new FormData();
    form.append("crawler_log", csv("access.csv", "x".repeat(3 * MIB)));
    const response = await handleRequest(uploadRequest("crawler-log", form), dependencies);
    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(seen[0]?.body.length).toBe(3 * MIB);
  });

  it("redirects only to a monitoring path or to the import panel", () => {
    expect(safeRedirect(panel, "en")).toBe(panel);
    expect(safeRedirect(`/en/monitoring/${siteId}?tab=history`, "en")).toBe("/en/monitoring");
    expect(safeRedirect("https://evil.example/", "en")).toBe("/en/monitoring");
  });
});

const projection = {
  state: "healthy",
  displayState: "healthy",
  statusDescriptor: {
    badge: "healthy",
    headingKey: "healthy",
    renderHeadingKey: "healthy",
    bodyKey: "healthy",
    primaryAction: null,
    action: null,
    actionLabelKey: null,
    icon: "ph-check",
    tone: "success",
  },
  operation: "completed",
  selectedResult: "on_track",
  selectedResultAt: 1_800_000_000_000,
  frequency: "every_day",
  selectedCheckCount: 1,
  lastCheckedAt: 1_800_000_000_000,
  nextCheckAt: 1_800_086_400_000,
  delivery: null,
  timeline: [],
  standardsUpdate: null,
} as const;

const batch: OutcomeImport = {
  id: "b7c2f4e1-1d3a-4c5b-9e8f-1a2b3c4d5e6f",
  sourceType: "crawler_log",
  dateFrom: "2026-07-01",
  dateTo: "2026-07-31",
  acceptedRows: 1200,
  rejectedRows: 3,
  retainedUntil: Date.UTC(2028, 6, 31),
};

const siteView = (
  outcomeImports: Extract<MonitoringView, { readonly _tag: "Site" }>["outcomeImports"],
): MonitoringView => ({
  _tag: "Site",
  capability: "manage",
  workspace: false,
  site: {
    id: siteId,
    domain: "example.com",
    status: "verified",
    schedule: "daily",
    maskedEmail: "o***@example.com",
  },
  sensitiveReady: false,
  projection,
  hasPolicy: true,
  selectedChecks: [],
  history: [],
  instructions: null,
  startingPoints: null,
  baselineScan: null,
  result: null,
  outcomeImports,
});

const settings = (
  view: MonitoringView,
  locale: "en" | "nl" = "en",
  notice: { readonly kind: "status" | "alert"; readonly key: string } | null = null,
): string =>
  renderToString(
    <MonitoringPage
      data={{ view, notice, posted: null, recoveryOpen: false, tab: "settings" }}
      locale={locale}
    />,
  );

describe("the outcome import panel", () => {
  it("shows the two forms with their limits and the empty list", () => {
    const html = settings(siteView({ imports: [], supplemental: false }));
    expect(html).toContain('id="outcome-imports"');
    // HTML attribute names do not depend on case; React writes `encType`.
    expect(html).toMatch(
      /<form[^>]*id="outcome-search-console-form"[^>]*enctype="multipart\/form-data"/i,
    );
    expect(html).toContain(`action="/en/monitoring/${siteId}/outcome-imports/crawler-log"`);
    expect(html).toContain('name="search_console_dates"');
    expect(html).toContain('name="search_console_filters"');
    expect(html).toContain('accept=".csv"');
    expect(html).toContain("CSV file, up to 2 MB.");
    expect(html).toContain("CSV file, up to 25 MB.");
    expect(html).toContain('id="outcome-imports-empty"');
    expect(html).not.toContain("monitoring-supplemental-evidence");
  });

  it("lists each import with its dates, counts, retention and delete form", () => {
    const en = settings(siteView({ imports: [batch], supplemental: true }));
    expect(en).toContain(`id="outcome-import-${batch.id}"`);
    expect(en).toContain("July 1, 2026");
    expect(en).toContain("July 31, 2026");
    expect(en).toContain("July 31, 2028");
    expect(en).toMatch(/1200[^<]*3/);
    expect(en).toContain('value="delete_outcome_import"');
    expect(en).toContain(`value="${batch.id}"`);
    expect(en).toContain('id="monitoring-supplemental-evidence"');
    const nl = settings(siteView({ imports: [batch], supplemental: true }), "nl");
    expect(nl).toContain("01-07-2026");
    expect(nl).toContain("31-07-2028");
    expect(outcomeDate(new Date(Date.UTC(2026, 0, 5)), "en")).toBe("January 5, 2026");
  });

  it("shows the message of an import in the panel, which is always visible", () => {
    const html = settings(siteView({ imports: [], supplemental: false }), "en", {
      kind: "alert",
      key: "outcome_error_invalid_header",
    });
    expect(html).not.toContain('id="monitoring-notice"');
    expect(html).toMatch(/<p[^>]*id="outcome-import-message"[^>]*role="alert"/);
    const beforeMessage = html.slice(0, html.indexOf('id="outcome-import-message"'));
    expect(beforeMessage.match(/<details\b/g)?.length ?? 0).toBe(
      beforeMessage.match(/<\/details>/g)?.length ?? 0,
    );
    const plain = settings(siteView({ imports: [], supplemental: false }));
    expect(plain).toContain('id="outcome-imports"');
    expect(plain).not.toContain('id="outcome-import-message"');
  });

  it("has no panel when the session may not import", () => {
    const html = settings(siteView(null));
    expect(html).not.toContain('id="outcome-imports"');
    expect(html).toContain('id="monitoring-advanced-settings"');
  });
});
