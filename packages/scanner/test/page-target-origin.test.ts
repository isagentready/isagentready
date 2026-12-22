/**
 * The page target of the checkers that also read the origin: discovery,
 * agent protocols and the training checker. A page scan reads robots.txt and
 * what the page links, and no other location of the origin.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import scannerCatalog from "../../i18n/catalog/scanner.json";
import type { ScanTarget } from "../src/checker.ts";
import type { Checkpoint } from "../src/checkpoint.ts";
import {
  BodyTooLarge,
  type FetchError,
  RequestRefused,
  TransportError,
} from "../src/fetch-errors.ts";
import {
  Fetcher,
  makeFetcher,
  type TransportRequest,
  type TransportResponse,
} from "../src/fetcher.ts";
import { version202701 } from "../src/methodology-2027-01.ts";
import { reasonMessage } from "../src/reason-messages.ts";
import { maxDurationMillis, runScan } from "../src/scanner.ts";
import { repeat } from "./support/text.ts";

const origin = "https://example.com";
const pageUrl = `${origin}/docs/start`;
const encoder = new TextEncoder();

type Answer = Effect.Effect<Partial<TransportResponse> & { readonly text?: string }, FetchError>;

const html = (body: string, head = ""): string =>
  `<!DOCTYPE html><html lang="en"><head><title>Start with the example</title>${head}</head><body><main><h1>Start</h1><p>${repeat("Install the package. ", 30)}</p>${body}</main></body></html>`;

const ok = (text: string, type = "text/html"): Answer =>
  Effect.succeed({ status: 200, headers: { "content-type": type }, text });
const status = (code: number, text = "<h1>Error</h1>"): Answer =>
  Effect.succeed({ status: code, headers: { "content-type": "text/html" }, text });
const robotsText = (text: string): Answer => ok(text, "text/plain");

interface Site {
  readonly page?: Answer;
  /** The answers of the page in order. The last answer repeats. */
  readonly pages?: ReadonlyArray<Answer>;
  readonly robots?: Answer;
  readonly other?: (request: TransportRequest) => Answer;
}

const acceptOf = (request: TransportRequest): string =>
  Arr.findFirst(request.headers ?? [], ([name]) => name === "accept").pipe((found) =>
    found._tag === "Some" ? found.value[1] : "",
  );

const isMarkdown = (request: TransportRequest): boolean =>
  Str.includes("text/markdown")(acceptOf(request));

/** One line per request to the transport: the path, and the Markdown requests by name. */
const nameOf = (request: TransportRequest): string =>
  isMarkdown(request) ? `markdown ${request.url}` : Str.replace(request.url, origin, "");

/** Runs a scan on a fake transport and records each request. */
const scanOf = (
  url: string,
  site: Site,
  target: ScanTarget = "page",
  retryDelay: { readonly homepageRetryDelayMillis?: number } = { homepageRetryDelayMillis: 0 },
) =>
  Effect.gen(function* () {
    const requests: Array<TransportRequest> = [];
    let pageFetches = 0;
    const nextPage = (): Answer => {
      const pages = site.pages ?? [site.page ?? ok(html(""))];
      const answer = pages[Math.min(pageFetches, pages.length - 1)];
      pageFetches += 1;
      return answer ?? status(500);
    };
    const answerOf = (request: TransportRequest): Answer => {
      if (request.url === `${origin}/robots.txt`) {
        return site.robots ?? robotsText("User-agent: *\nAllow: /");
      }
      return request.url === url && !isMarkdown(request)
        ? nextPage()
        : (site.other?.(request) ?? status(404));
    };
    const fetcher = makeFetcher({
      exchange: (request) =>
        Effect.suspend(() => {
          requests.push(request);
          return Effect.map(answerOf(request), ({ text, ...response }) => ({
            status: 200,
            headers: {},
            body: encoder.encode(text ?? ""),
            final_url: request.url,
            ...response,
          }));
        }),
      tcpReachable: () => Effect.succeed(true),
    });
    const run = yield* runScan(url, {
      methodologyVersion: "2027-01",
      target,
      ...retryDelay,
    }).pipe(Effect.provideService(Fetcher, fetcher), Effect.orDie);
    const checkpoints = Arr.flatMap(run.categories, (category) => category.checkpoints);
    return {
      run,
      checkpoints,
      requests,
      names: Arr.map(requests, nameOf),
      of: (id: string): Checkpoint | undefined =>
        Arr.findFirst(checkpoints, (item) => item.id === id).pipe((found) =>
          found._tag === "Some" ? found.value : undefined,
        ),
    };
  });

const sorted = (values: ReadonlyArray<string>): ReadonlyArray<string> =>
  Arr.sort(values, Order.String);

const dutch = new Map(
  Arr.map(scannerCatalog.messages, ({ msgid, translations }) => [msgid, translations.nl[0] ?? ""]),
);

/** The links of a page that make the checkers send as many requests as they can. */
const busyHead = Arr.join(
  [
    ...Arr.map(
      ["a.md", "b.md", "c.md"],
      (file) => `<link rel="alternate" type="text/markdown" href="/docs/${file}">`,
    ),
    ...Arr.map(
      ["llms.txt", "agents.md", "openapi.json", "llms-full.txt"],
      (file) => `<link rel="describedby" href="/docs/${file}">`,
    ),
    ...Arr.map(Arr.range(1, 8), (index) => `<script src="/app-${index}.js"></script>`),
    '<link rel="service-desc" href="/openapi.json"><link rel="ai-catalog" href="/catalog.json">',
  ],
  "",
);
const busyBody =
  '<a href="/about">About</a><a href="/pricing">Pricing</a><a href="/developers">Developer documentation</a><button class="add-to-cart">Add to cart</button>';

describe("the page target of a full scan", () => {
  it.effect("gives exactly the page checkpoints of the version and te.6", () =>
    Effect.gen(function* () {
      const { checkpoints, run } = yield* scanOf(pageUrl, { page: ok(html(busyBody, busyHead)) });
      const training = run.training_exposure?.checks ?? [];
      expect(sorted(Arr.map([...checkpoints, ...training], ({ id }) => id))).toEqual(
        sorted(
          Arr.flatMap(version202701.checkpoints, ({ id, scope }) => (scope === "page" ? [id] : [])),
        ),
      );
    }),
  );

  it.effect("gives the site results for the home page, apart from the texts of the target", () =>
    Effect.gen(function* () {
      const home = `${origin}/`;
      const site: Site = {
        page: ok(
          html(
            '<a href="/private/x">Private</a><form action="/search"><input name="q"></form>',
            '<script src="/app.js"></script>',
          ),
        ),
        robots: robotsText("User-agent: *\nDisallow: /private/\n\nUser-agent: CCBot\nDisallow: /"),
      };
      const pageRun = yield* scanOf(home, site);
      const siteRun = yield* scanOf(home, site, "site");
      const facts = ({ id, max_score, reason_code, score, status: result }: Checkpoint) => ({
        id,
        max_score,
        reason_code: reason_code ?? null,
        score,
        status: result,
      });
      const ids = Arr.map(pageRun.checkpoints, ({ id }) => id);
      expect(Arr.map(pageRun.checkpoints, facts)).toEqual(
        Arr.map(
          Arr.filter(siteRun.checkpoints, ({ id }) => Arr.contains(ids, id)),
          facts,
        ),
      );
      expect(pageRun.of("1.2")).toMatchObject({ reason_code: "ai_crawlers_path_restricted" });
      expect(pageRun.of("1.8")?.details_bindings).not.toHaveProperty("missing_path_result");
      expect(siteRun.of("1.8")?.details_bindings).toHaveProperty("missing_path_result");
    }),
  );
});

describe("the requests of a page scan", () => {
  it.effect("reads the page, robots.txt and what the page links, and no origin location", () =>
    Effect.gen(function* () {
      const { names } = yield* scanOf(pageUrl, { page: ok(html(busyBody, busyHead)) });
      expect(sorted(names)).toEqual(
        sorted([
          "/docs/start",
          "/robots.txt",
          `markdown ${pageUrl}`,
          "/docs/a.md",
          "/docs/b.md",
          "/docs/llms.txt",
          "/docs/agents.md",
          "/docs/openapi.json",
          ...Arr.map(Arr.range(1, 5), (index) => `/app-${index}.js`),
        ]),
      );
    }),
  );

  it.effect("sends at most 14 fetches, with the second fetch of the gate", () =>
    Effect.gen(function* () {
      const { requests } = yield* scanOf(pageUrl, {
        pages: [status(503), ok(html(busyBody, busyHead))],
      });
      expect(requests.length).toBe(14);
      // The transport can send one more request for each redirect, and one retry for each of these.
      const most = Arr.reduce(
        requests,
        0,
        (sum, { maxRedirects, maxRetries }) => sum + (maxRedirects + 1) * (maxRetries + 1),
      );
      expect(most).toBeLessThanOrEqual(168);
    }),
  );

  it.effect("ends within the duration bound when the site answers slowly", () =>
    Effect.gen(function* () {
      const slow = 19_000;
      const startedAt = yield* Clock.currentTimeMillis;
      const late = (answer: Answer): Answer => Effect.andThen(Effect.sleep(slow), answer);
      const fiber = yield* Effect.forkChild(
        Effect.andThen(
          scanOf(
            pageUrl,
            {
              pages: [late(status(503)), late(ok(html(busyBody, busyHead)))],
              robots: late(robotsText("")),
              other: () => late(status(404)),
            },
            "page",
            {},
          ),
          Clock.currentTimeMillis,
        ),
      );
      yield* TestClock.adjust(300_000);
      const duration = (yield* Fiber.join(fiber)) - startedAt;
      const fetcher = makeFetcher({
        exchange: () => Effect.fail(new TransportError({ reason: "closed" })),
        tcpReachable: () => Effect.succeed(false),
      });
      expect(duration).toBe(77_000);
      expect(duration).toBeLessThanOrEqual(maxDurationMillis(fetcher, undefined, "page"));
      expect(maxDurationMillis(fetcher, undefined, "page")).toBeLessThan(
        maxDurationMillis(fetcher),
      );
    }),
  );
});

describe("1.2 of a page target", () => {
  const onlyDocs = "User-agent: *\nDisallow: /\nAllow: /docs/";

  it.effect("passes for a page under an allowed path, where the site fails", () =>
    Effect.gen(function* () {
      const site: Site = {
        page: ok(html('<a href="/docs/next">Next</a>')),
        robots: robotsText(onlyDocs),
      };
      expect((yield* scanOf(pageUrl, site)).of("1.2")).toMatchObject({
        status: "pass",
        details:
          "AI crawlers have path restrictions, but none covers this page or a page that it links.",
      });
      expect((yield* scanOf(pageUrl, site, "site")).of("1.2")).toMatchObject({
        status: "fail",
        reason_code: "ai_crawlers_all_disallowed",
      });
    }),
  );

  it.effect("fails for a page outside the allowed path", () =>
    Effect.gen(function* () {
      const { of } = yield* scanOf(`${origin}/blog/post`, { robots: robotsText(onlyDocs) });
      expect(of("1.2")).toMatchObject({
        status: "fail",
        reason_code: "ai_crawlers_all_disallowed",
        details: "No evaluated AI crawler can fetch this page: %{disallowed}.",
      });
    }),
  );

  it.effect("is partial for an allowed page that links a disallowed page", () =>
    Effect.gen(function* () {
      const { of } = yield* scanOf(pageUrl, {
        page: ok(html('<a href="/">Home</a>')),
        robots: robotsText(onlyDocs),
      });
      expect(of("1.2")).toMatchObject({
        status: "partial",
        reason_code: "ai_crawlers_path_restricted",
        details:
          "AI crawlers that cannot fetch a page that this page links (%{restricted_count}): %{restricted}. Example: %{example_path}.",
        details_bindings: { example_path: "/" },
      });
    }),
  );

  it.effect("names the crawlers that cannot fetch the page", () =>
    Effect.gen(function* () {
      const { of } = yield* scanOf(pageUrl, {
        robots: robotsText(
          "User-agent: Amazonbot\nUser-agent: GPTBot\nDisallow: /docs/\n\nUser-agent: *\nAllow: /",
        ),
      });
      expect(of("1.2")).toMatchObject({
        status: "fail",
        reason_code: "ai_crawlers_some_disallowed",
        details: "Some AI crawlers cannot fetch this page: %{disallowed}. Full access: %{allowed}.",
        details_bindings: { disallowed: "Amazonbot" },
        observed: { training_disallowed: ["GPTBot"], training_restricted: [] },
      });
    }),
  );
});

/** The page that redirects from `/docs/start` to `to`. */
const redirected = (to: string, body = ""): Answer =>
  Effect.map(ok(html(body)), (response) => ({ ...response, final_url: `${origin}${to}` }));

describe("a page target that redirects", () => {
  const blocks = {
    "the requested path": "User-agent: *\nDisallow: /docs/",
    "the final path": "User-agent: *\nDisallow: /guide/",
  } as const;

  it.effect.each(Rec.toEntries(blocks))("fails 1.2 when robots.txt blocks %s", ([, robots]) =>
    Effect.gen(function* () {
      const { of } = yield* scanOf(pageUrl, {
        page: redirected("/guide/start"),
        robots: robotsText(robots),
      });
      expect(of("1.2")).toMatchObject({
        status: "fail",
        reason_code: "ai_crawlers_all_disallowed",
      });
    }),
  );

  it.effect("reads the Content-Usage rule of the final path", () =>
    Effect.gen(function* () {
      const { run } = yield* scanOf(pageUrl, {
        page: redirected("/guide/start"),
        robots: robotsText("User-agent: *\nContent-Usage: /guide/ train-ai=n\nAllow: /"),
      });
      expect(run.training_exposure?.checks).toMatchObject([{ id: "te.6", status: "found" }]);
    }),
  );
});

describe("the links of a page target", () => {
  const head = (base: string): string =>
    `${base}<link rel="alternate" type="text/markdown" href="page.md"><link rel="describedby" href="llms.txt">`;
  const linkFiles = (names: ReadonlyArray<string>): ReadonlyArray<string> =>
    sorted(Arr.filter(names, (name) => /^\/.*(?:page\.md|llms\.txt)$/.test(name)));

  it.effect("resolve against the page without a base element", () =>
    Effect.gen(function* () {
      const { names } = yield* scanOf(pageUrl, { page: ok(html("", head(""))) });
      expect(linkFiles(names)).toEqual(["/docs/llms.txt", "/docs/page.md"]);
    }),
  );

  it.effect("resolve against the base element", () =>
    Effect.gen(function* () {
      const { names } = yield* scanOf(pageUrl, { page: ok(html("", head('<base href="/">'))) });
      expect(linkFiles(names)).toEqual(["/llms.txt", "/page.md"]);
    }),
  );

  it.effect("send no request to the origin when the base element names another origin", () =>
    Effect.gen(function* () {
      const { names, of } = yield* scanOf(pageUrl, {
        page: ok(
          html('<a href="secret">Secret</a>', head('<base href="https://cdn.example.org/">')),
        ),
        robots: robotsText("User-agent: *\nDisallow: /docs/secret"),
      });
      expect(linkFiles(names)).toEqual([]);
      expect(of("1.2")?.status).toBe("pass");
    }),
  );

  it.effect("do not count inside a template", () =>
    Effect.gen(function* () {
      const { names, of } = yield* scanOf(pageUrl, {
        page: ok(html(`<template>${head("")}<a href="/secret">Secret</a></template>`)),
        robots: robotsText("User-agent: *\nDisallow: /secret"),
      });
      expect(linkFiles(names)).toEqual([]);
      expect(of("1.2")?.status).toBe("pass");
    }),
  );
});

describe("the work limits of 1.2 for a page target", () => {
  const many = (count: number, line: (index: number) => string): string =>
    Arr.join(["User-agent: *", ...Arr.map(Arr.range(1, count), line)], "\n");
  const limits = {
    "too many rules": [pageUrl, many(5_001, (index) => `Disallow: /docs/start${index}`)],
    "too much matcher work": [
      `${origin}/${repeat("a", 1_500)}`,
      many(400, (index) => `Disallow: *${repeat("b", 100)}${index}`),
    ],
  } as const;

  it.effect.each(Rec.toEntries(limits))(
    "gives a restriction without a confirmed page for %s",
    ([, [url, robots]]) =>
      Effect.gen(function* () {
        const { of } = yield* scanOf(url, { robots: robotsText(robots) });
        expect(of("1.2")).toMatchObject({
          status: "partial",
          reason_code: "ai_crawlers_path_restricted",
          details:
            "Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
        });
      }),
  );

  it.effect("counts the work for the page path one time", () =>
    Effect.gen(function* () {
      const { of } = yield* scanOf(`${origin}/${repeat("a", 999)}`, {
        robots: robotsText(many(50, () => `Disallow: /${repeat("a", 98)}*b`)),
      });
      expect(of("1.2")?.status).toBe("pass");
    }),
  );

  it.effect("does not call a final path allowed that is too long for the matcher", () =>
    Effect.gen(function* () {
      const { of } = yield* scanOf(pageUrl, {
        page: redirected(`/blocked/${repeat("x", 2_048)}`),
        robots: robotsText("User-agent: *\nDisallow: /blocked/"),
      });
      expect(of("1.2")).toMatchObject({
        status: "partial",
        reason_code: "ai_crawlers_path_restricted",
      });
    }),
  );

  it.effect("also apply to te.6", () =>
    Effect.gen(function* () {
      const rules = many(400, (index) => `Disallow: *${repeat("b", 100)}${index}`);
      const { run } = yield* scanOf(`${origin}/${repeat("a", 1_000)}`, {
        robots: robotsText(`${rules}\nContent-Usage: train-ai=n`),
      });
      expect(run.training_exposure?.checks).toMatchObject([
        {
          id: "te.6",
          status: "not_found",
          details:
            "Content-Usage evidence was present but no understood preference could be derived, so the preference is unknown.",
        },
      ]);
    }),
  );

  it.effect("does not match the path past the rule limit", () =>
    Effect.gen(function* () {
      const { of } = yield* scanOf(pageUrl, {
        robots: robotsText(many(5_001, () => "Disallow: /docs/")),
      });
      expect(of("1.2")).toMatchObject({
        status: "partial",
        reason_code: "ai_crawlers_path_restricted",
      });
    }),
  );
});

describe("4.1 of a page target", () => {
  const code = "navigator.modelContext.registerTool({ name: 'search' });";
  const pages = {
    "a relative script": ["", "webmcp.js", "/docs/webmcp.js"],
    "a parent path": ["", "../webmcp.js", "/webmcp.js"],
    "a root path": ["", "/webmcp.js", "/webmcp.js"],
    "a base element": ['<base href="/assets/">', "webmcp.js", "/assets/webmcp.js"],
  } as const;

  it.effect.each(Rec.toEntries(pages))(
    "reads the script URL of a browser for %s",
    ([, [head, src, path]]) =>
      Effect.gen(function* () {
        const { names, of } = yield* scanOf(pageUrl, {
          page: ok(html("", `${head}<script src="${src}"></script>`)),
          other: ({ url }) =>
            url === `${origin}${path}` ? ok(code, "text/javascript") : status(404),
        });
        expect(Arr.filter(names, Str.endsWith(".js"))).toEqual([path]);
        expect(of("4.1")?.status).not.toBe("skip");
        expect(of("4.1")?.score).toBeGreaterThan(0);
      }),
  );
});

describe("the scripts of 4.1 of a page target", () => {
  it.effect("leave out another origin and a template", () =>
    Effect.gen(function* () {
      const { names } = yield* scanOf(pageUrl, {
        page: ok(
          html(
            '<template><script src="/webmcp-template.js"></script></template>',
            '<script src="https://cdn.example.org/webmcp.js"></script><script src="/app.js"></script>',
          ),
        ),
      });
      expect(Arr.filter(names, Str.endsWith(".js"))).toEqual(["/app.js"]);
    }),
  );
});

describe("1.8 of a page target", () => {
  it.effect("fails for a missing page with the reason of an HTTP error", () =>
    Effect.gen(function* () {
      const { of } = yield* scanOf(pageUrl, { page: status(404) });
      expect(of("1.8")).toMatchObject({ status: "fail", reason_code: "page_http_error" });
      // The gate of the version gives `access_error` for each code that it does not list.
      expect(version202701.gate.id).toBe("1.8");
      expect(version202701.gate.reasons.get("page_http_error") ?? "access_error").toBe(
        "access_error",
      );
    }),
  );

  const failures: ReadonlyArray<readonly [string, Answer]> = [
    ["a large body", Effect.fail(new BodyTooLarge({ limit: 2_000_000 }))],
    ["a redirect to HTTP", Effect.fail(new RequestRefused({ reason: "redirect_downgrade" }))],
    ["a redirect loop", Effect.fail(new RequestRefused({ reason: "too_many_redirects" }))],
    ["a TLS error", Effect.fail(new TransportError({ reason: "tls_error" }))],
    ["a closed connection", Effect.fail(new TransportError({ reason: "closed" }))],
    ["a refused request", status(403)],
    ["a server error", status(500)],
  ];

  it.effect.each(failures)("names the page and has a Dutch text for %s", ([, answer]) =>
    Effect.gen(function* () {
      const { checkpoints, of, run } = yield* scanOf(pageUrl, { page: answer });
      const gate = of("1.8");
      expect(gate?.status).toBe("fail");
      for (const text of [gate?.details, gate?.recommendation]) {
        expect(dutch.get(text ?? ""), text ?? "no text").toBeTruthy();
      }
      const shown = Arr.flatMap(
        [...checkpoints, ...(run.training_exposure?.checks ?? [])],
        (item) => [item.details, "recommendation" in item ? item.recommendation : null],
      );
      expect(Arr.filter(shown, (text) => /home ?page/i.test(text ?? ""))).toEqual([]);
    }),
  );

  it("claims no more than the evidence of 1.2 in the page messages", () => {
    // A training crawler can have access, and a limit can decide without a blocked page.
    expect(reasonMessage("ai_crawlers_all_disallowed", "page")?.msgid).toBe(
      "No evaluated AI crawler can fetch this page.",
    );
    expect(reasonMessage("ai_crawlers_path_restricted", "page")?.msgid).toBe(
      "robots.txt can block AI crawlers from this page or from a page that it links to.",
    );
  });

  it("has a page message in both languages for each reason that names the homepage", () => {
    const codes = [
      "ai_crawlers_all_disallowed",
      "ai_crawlers_path_restricted",
      "ai_crawlers_some_disallowed",
      "bot_access_blocked",
      "bot_access_challenge",
      "markdown_negotiation_incomplete",
      "markdown_negotiation_missing",
      "page_http_error",
      "page_unreachable",
    ];
    for (const code of codes) {
      const message = reasonMessage(code, "page")?.msgid ?? "";
      expect(message, code).toMatch(/this page/i);
      expect(message, code).not.toMatch(/homepage/i);
      expect(dutch.get(message), code).toMatch(/deze pagina/i);
      expect(reasonMessage(code)?.msgid, code).not.toBe(message);
    }
    expect(reasonMessage("heading_h1_missing", "page")).toEqual(
      reasonMessage("heading_h1_missing"),
    );
  });
});

describe("the example commands of a page target", () => {
  it.effect("shows the scanned URL and not the root", () =>
    Effect.gen(function* () {
      const { of } = yield* scanOf(pageUrl, { page: status(404) });
      expect(of("1.8")?.code_example).toContain(`GPTBot/1.0)" '${pageUrl}'`);
      expect(of("1.7")?.code_example).toContain(`Accept: text/markdown" '${pageUrl}'`);
    }),
  );

  const urls = {
    "a legal quote and dollar sign": ["/O'Reilly/$1?q=a&b", "/O'\\''Reilly/$1?q=a&b"],
    "characters that a URL cannot hold": ['/a b`x`"\\/é', "/a%20b%60x%60%22%5C/%C3%A9"],
    "a curl range": ["/item[1-2]{a,b}", "/item%5B1-2%5D%7Ba,b%7D"],
    "an escape": ["/a%27b%2Fc", "/a%27b%2Fc"],
  } as const;

  it.effect.each(Rec.toEntries(urls))(
    "is one shell argument with the scanned URL for %s",
    ([, [path, argument]]) =>
      Effect.gen(function* () {
        const { of } = yield* scanOf(`${origin}${path}`, { page: status(404) });
        expect(of("1.8")?.code_example).toContain(`GPTBot/1.0)" '${origin}${argument}'`);
      }),
  );
});

describe("the training checker of a page target", () => {
  const usages = {
    "a preference": [
      robotsText("User-agent: *\nContent-Usage: /docs/ train-ai=n\nAllow: /"),
      "found",
      "A valid applicable Content-Usage preference was found.",
    ],
    "a preference for another path": [
      robotsText("User-agent: *\nContent-Usage: /blog/ train-ai=n\nAllow: /"),
      "not_found",
      "No valid applicable Content-Usage preference was found.",
    ],
    "a preference that nobody can read": [
      robotsText("User-agent: *\nContent-Usage: /docs/ train-ai=maybe\nAllow: /"),
      "not_found",
      "Content-Usage evidence was present but no understood preference could be derived, so the preference is unknown.",
    ],
  } as const;

  it.effect.each(Rec.toEntries(usages))(
    "gives te.6 of the page and its text as the summary for %s",
    ([, [robots, expected, text]]) =>
      Effect.gen(function* () {
        const { run } = yield* scanOf(pageUrl, { robots });
        expect(run.training_exposure).toMatchObject({
          checks: [{ id: "te.6", status: expected, details: text }],
          summary: text,
        });
        expect(dutch.get(text), text).toBeTruthy();
      }),
  );

  it.effect("gives a translated summary when robots.txt does not answer in time", () =>
    Effect.gen(function* () {
      // The transport gives no answer, so the time limit of the checker decides.
      const fiber = yield* Effect.forkChild(scanOf(pageUrl, { robots: Effect.never }));
      yield* TestClock.adjust(300_000);
      const { run } = yield* Fiber.join(fiber);
      const summary = run.training_exposure?.summary ?? "";
      expect(run.training_exposure?.checks).toMatchObject([{ id: "te.6", details: summary }]);
      expect(dutch.get(summary), summary).toBeTruthy();
    }),
  );
});
