/**
 * Local fixture sites for the stack lane and the runner tests.
 *
 * Each host below `.fixture.test` resolves to 127.0.0.1, and the outbound
 * policy trusts only that address. The runner tests serve the sites over
 * real TCP on the test machine (`startFixtureServer`). The container of the
 * stack lane answers them in memory (`fixtureHttpClient`): its outbound TCP
 * goes through the egress proxy of the platform, which does not reach a
 * loopback server. Both answer from the same table. Only
 * `SCAN_RUNNER_FIXTURES=1` turns fixture mode on.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
import { equals, ipv4, type IpAddress } from "@isagentready/outbound-transport/ip-address";
import {
  HttpClient,
  HttpClientError,
  OtherReason,
  PosixReason,
  type ResponseEvent,
} from "@isagentready/outbound-transport/http-client";
import { Resolver, ResolverError } from "@isagentready/outbound-transport/resolver";
import { TcpProbe, TcpProbeError } from "@isagentready/outbound-transport/tcp-probe";

export const loopback: IpAddress = ipv4(127, 0, 0, 1);

/**
 * A fixture host that resolves to a private address. The address policy
 * refuses each request to it, as it refuses a public name that points into
 * a private network.
 */
export const privateHost = "private.fixture.test";
const privateAddress: IpAddress = ipv4(10, 0, 0, 1);

interface FixtureResponse {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
  /** Wait this long before the response. */
  readonly delayMs?: number;
}

const html = (body: string): FixtureResponse => ({
  status: 200,
  contentType: "text/html; charset=utf-8",
  body,
});

const text = (body: string): FixtureResponse => ({
  status: 200,
  contentType: "text/plain; charset=utf-8",
  body,
});

const notFound: FixtureResponse = { status: 404, contentType: "text/plain", body: "Not Found" };

const readyHome = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Ready Fixture Shop</title>
<meta name="description" content="A local fixture site for the scan pipeline tests.">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Ready Fixture Shop","url":"http://ready.fixture.test/"}</script>
</head>
<body>
<header><nav><a href="/about">About the shop</a></nav></header>
<main>
<h1>Ready Fixture Shop</h1>
<p>This page exists only for tests.</p>
<form action="/search" method="get"><label for="q">Search</label><input id="q" name="q" type="search"><button type="submit">Search</button></form>
</main>
</body>
</html>`;

const auditPage = (title: string, links: string): string => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title></head>
<body><main><h1>${title}</h1><p>Audit fixture page.</p>${links}</main></body>
</html>`;

/**
 * The site of the audit tests. robots.txt excludes \`/private/\`. The
 * hostile page has a title and links that must stay text in the report and
 * the exports: markup, a spreadsheet formula and a \`javascript:\` link.
 */
const auditSite: Readonly<Record<string, FixtureResponse>> = {
  "/": html(
    auditPage(
      "Audit Fixture Home",
      '<a href="/guide">Guide</a> <a href="/pricing">Pricing</a> <a href="/private/report">Private</a> <a href="/hostile">Hostile</a> <a href="javascript:alert(1)">Script</a> <a href="https://elsewhere.example/">Elsewhere</a>',
    ),
  ),
  "/robots.txt": text(
    "User-agent: *\nDisallow: /private/\nSitemap: http://audit.fixture.test/sitemap.xml\n",
  ),
  "/sitemap.xml": {
    status: 200,
    contentType: "application/xml",
    body: '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>http://audit.fixture.test/contact</loc></url></urlset>',
  },
  "/guide": html(auditPage("Guide", '<a href="/">Home</a>')),
  "/pricing": html(auditPage("Pricing", '<a href="/">Home</a>')),
  "/contact": html(auditPage("Contact", '<a href="/">Home</a>')),
  "/private/report": html(auditPage("Private", "")),
  "/hostile": html(
    auditPage(
      "=HYPERLINK(&quot;http://evil.example&quot;)&lt;script&gt;alert(1)&lt;/script&gt;",
      '<a href="/%3Cscript%3Ealert(1)%3C/script%3E">markup</a> <a href="/=cmd|calc">formula</a>',
    ),
  ),
};

const xml = (body: string): FixtureResponse => ({
  status: 200,
  contentType: "application/xml",
  body,
});

const toolsHome = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tools Fixture Shop | Home</title>
<meta name="description" content="A local fixture site for the free tools.">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Tools Fixture Shop","url":"http://tools.fixture.test/"}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":""}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization",}</script>
</head>
<body><main><h1>Tools Fixture Shop</h1><p>This page exists only for tests.</p></main></body>
</html>`;

const toolsSitemap = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>http://tools.fixture.test/</loc></url>
<url><loc>http://tools.fixture.test/pricing</loc></url>
<url><loc>http://tools.fixture.test/docs/getting-started</loc></url>
</urlset>`;

/** A very long line, to test that a page bounds what it shows. */
const longSegment = Str.repeat("a", 20_000);

/** C0 control and right-to-left override characters, to test that a page shows them as harmless text. */
const bell = String.fromCodePoint(7);
const rtlOverride = String.fromCodePoint(0x20_2e);

/**
 * A hostile site: markup in the title and in each value, `javascript:` URLs,
 * very long lines, control characters and right-to-left overrides. The tool
 * pages must show each value as inert text.
 */
const hostileHome = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title><img src=x onerror=alert(1)> Hostile ${rtlOverride}gnp.exe Shop | Home</title>
<meta name="description" content="<b>bold</b> ${bell} description">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","@id":"javascript:alert(2)","name":"<script>alert(3)<\\/script>${rtlOverride}gnp.exe","url":"javascript:alert(4)"}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":["<\\/script><img src=x onerror=alert(5)>","${longSegment}"]}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product"${bell}}</script>
</head>
<body><main><h1>Hostile</h1><a href="javascript:alert(6)">Click</a></main></body>
</html>`;

const hostileSitemap = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>javascript:alert(7)</loc></url>
<url><loc>http://hostile.fixture.test/&lt;img src=x onerror=alert(8)&gt;</loc></url>
<url><loc>http://hostile.fixture.test/${rtlOverride}fdp.exe</loc></url>
<url><loc>http://hostile.fixture.test/${longSegment}</loc></url>
</urlset>`;

const hostileRobots = Arr.join(
  [
    "User-agent: GPTBot",
    "Disallow: /<script>alert(9)</script>",
    `Disallow: /${longSegment}`,
    `Allow: /${rtlOverride}evil${bell}`,
    "",
    "User-agent: <img src=x onerror=alert(10)>",
    "Disallow: /",
    "",
    "Sitemap: http://hostile.fixture.test/sitemap.xml",
    "",
  ],
  "\n",
);

/** A body over the 2 MB limit of the tool fetches. */
const largeBody = Str.repeat("User-agent: *\nDisallow: /x\n", 100_000);

/** Hostile page text for the rendering tests: markup, entities, a javascript: link and bidi controls. */
const hostileReportHome = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>&lt;script&gt;alert(1)&lt;/script&gt; \u202Egnp.exe \u200B&amp;xxe;</title>
<meta name="description" content="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">
</head>
<body>
<main>
<h1>&lt;svg onload=alert(1)&gt; ${Str.repeat(2_000)("x")}</h1>
<a href="javascript:alert(document.domain)">&lt;a href=&quot;https://evil.example/login&quot;&gt;Click&lt;/a&gt;</a>
<img src="https://evil.example/pixel.png">
</main>
</body>
</html>`;

const docsPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Start | Docs Fixture</title>
<meta name="description" content="A documentation page for the page scan tests.">
</head>
<body><main><h1>Start</h1><p>This page exists only for tests.</p><h2>Install</h2><p>There is nothing to install.</p></main></body>
</html>`;

/**
 * The site of the page scan tests: one page for each end of a page scan. A
 * page scan of a path that is not here gets the answer 404.
 */
const docsSite: Readonly<Record<string, FixtureResponse>> = {
  "/": html(docsPage),
  "/robots.txt": text("User-agent: *\nAllow: /\n"),
  "/docs/start": html(docsPage),
  "/docs/blocked": { status: 403, contentType: "text/html", body: "<h1>Forbidden</h1>" },
  "/docs/slow": { ...html(docsPage), delayMs: 120_000 },
};

/** The pages of each fixture host, by path. */
const sites: Readonly<Record<string, Readonly<Record<string, FixtureResponse>>>> = {
  "ready.fixture.test": {
    "/": html(readyHome),
    "/robots.txt": text(
      "User-agent: *\nAllow: /\nSitemap: http://ready.fixture.test/sitemap.xml\n",
    ),
    "/llms.txt": text("# Ready Fixture Shop\n\n> A local fixture site.\n"),
    "/sitemap.xml": {
      status: 200,
      contentType: "application/xml",
      body: '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>http://ready.fixture.test/</loc></url></urlset>',
    },
  },
  // A second site with the same pages, for tests that need a site without an earlier scan.
  "twin.fixture.test": {
    "/": html(readyHome),
  },
  "gate.fixture.test": {
    "/": html(readyHome),
  },
  "audit.fixture.test": auditSite,
  "docs.fixture.test": docsSite,
  // The free tools: a robots.txt with rules for two crawlers, a sitemap and JSON-LD with issues.
  "tools.fixture.test": {
    "/": html(toolsHome),
    "/robots.txt": text(
      "User-agent: GPTBot\nDisallow: /private\n\nUser-agent: *\nAllow: /\n\nSitemap: http://tools.fixture.test/sitemap.xml\n",
    ),
    "/sitemap.xml": xml(toolsSitemap),
  },
  "hostile.fixture.test": {
    "/": html(hostileHome),
    "/robots.txt": text(hostileRobots),
    "/sitemap.xml": xml(hostileSitemap),
    "/llms.txt": text("# <script>alert(11)</script>\n\n- [x](javascript:alert(12))\n"),
  },
  // Each answer that a tool cannot use.
  "status.fixture.test": {
    "/robots.txt": { status: 503, contentType: "text/plain", body: "Unavailable" },
    "/": { status: 503, contentType: "text/plain", body: "Unavailable" },
    "/feed": { status: 200, contentType: "application/json", body: "{}" },
  },
  "large.fixture.test": {
    "/": html(largeBody),
    "/robots.txt": text(largeBody),
  },
  "hostile-report.fixture.test": {
    "/": html(hostileReportHome),
  },
  // The home page answers after two minutes, longer than any scan deadline.
  "slow.fixture.test": {
    "/": { ...html("<!doctype html><title>Slow</title>"), delayMs: 120_000 },
  },
};

/**
 * `site-<n>.fixture.test` serves the pages of `ready.fixture.test`. A series
 * of scans then needs no cooldown wait, for example to measure the runner.
 * `block.fixture.test`, `broken.fixture.test`, `heap.fixture.test`, `oom-heap.fixture.test` and
 * `oom-instance.fixture.test` also serve them: their scans meet a test hook (see `testHooks.ts`).
 */
const numberedSite = /^(site-\d{1,4}|block|broken|heap|oom-heap|oom-instance)\.fixture\.test$/;

/**
 * `paced-<n>.fixture.test` serves the same pages, but the home page answers
 * after 3 seconds. A scan then takes long enough for others to wait in the
 * scanner queue, and stays far below each deadline.
 */
const pacedSite = /^paced-\d{1,4}\.fixture\.test$/;

const readyPages = sites["ready.fixture.test"] ?? {};

const pacedPages: Readonly<Record<string, FixtureResponse>> = {
  ...readyPages,
  "/": { ...html(readyHome), delayMs: 3_000 },
};

/**
 * `slow-<n>.fixture.test` serves the pages of `slow.fixture.test`. Several
 * slow scans then keep each scan instance busy, for example to show that a
 * tool run does not wait for them.
 */
const numberedSlowSite = /^slow-\d{1,4}\.fixture\.test$/;

/**
 * `<name>.relay.fixture.test` has no pages of its own: the fixture client
 * relays each request to the test server of the stack lane (`relayLayer`).
 * A test then serves a proof file that it learns at run time, and records
 * each webhook request that reaches the site.
 */
const relaySite = /^[a-z0-9-]{1,40}\.relay\.fixture\.test$/;

/** Official crawler IP registry hosts relayed to the stack-lane test server in fixture mode. */
const crawlerSourceHosts: ReadonlySet<string> = new Set([
  "developers.google.com",
  "www.bing.com",
  "openai.com",
]);

/** True for a relay host. */
export const isRelayHost = (host: string): boolean => {
  const name = Str.toLowerCase(host);
  return relaySite.test(name) || crawlerSourceHosts.has(name);
};

/** The pages of a fixture host, or `undefined` for a host that does not exist. */
const pagesOf = (host: string): Readonly<Record<string, FixtureResponse>> | undefined => {
  const name = Str.toLowerCase(host);
  if (isRelayHost(name)) {
    return {};
  }
  if (numberedSite.test(name)) {
    return readyPages;
  }
  if (pacedSite.test(name)) {
    return pacedPages;
  }
  return numberedSlowSite.test(name) ? sites["slow.fixture.test"] : sites[name];
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const reasonPhrases: Readonly<Record<number, string>> = {
  200: "OK",
  404: "Not Found",
  503: "Service Unavailable",
};

/** The request line and the `host` header of one HTTP/1.1 request head. */
const parseHead = (
  head: string,
): { readonly method: string; readonly host: string; readonly path: string } => {
  const lines = Str.split(head, "\r\n");
  const parts = Str.split(Arr.headNonEmpty(lines), " ");
  const method = parts[0] ?? "GET";
  const target = parts[1] ?? "/";
  const hostLine = Arr.findFirst(lines, (line) => Str.startsWith("host:")(Str.toLowerCase(line)));
  const host = Option.match(hostLine, {
    onNone: () => "",
    onSome: (line) => Str.trim(Str.slice(5)(line)),
  });
  return {
    method,
    host: Str.toLowerCase(Arr.headNonEmpty(Str.split(host, ":"))),
    path: Arr.headNonEmpty(Str.split(target, "?")),
  };
};

const responseBytes = (page: FixtureResponse, method: string): Uint8Array => {
  const body = encoder.encode(page.body);
  const head = Arr.join(
    [
      `HTTP/1.1 ${page.status} ${reasonPhrases[page.status] ?? "Status"}`,
      `content-type: ${page.contentType}`,
      `content-length: ${body.length}`,
      "connection: close",
      "",
      "",
    ],
    "\r\n",
  );
  const headBytes = encoder.encode(head);
  if (method === "HEAD") {
    return headBytes;
  }
  const bytes = new Uint8Array(headBytes.length + body.length);
  bytes.set(headBytes);
  bytes.set(body, headBytes.length);
  return bytes;
};

/** Answers one connection: one request, one response, then close. */
const serve = (socket: Socket): void => {
  let received = "";
  socket.on("error", () => socket.destroy());
  socket.on("data", (chunk: Uint8Array) => {
    received += decoder.decode(chunk, { stream: true });
    if (!Str.includes("\r\n\r\n")(received)) {
      return;
    }
    socket.removeAllListeners("data");
    const request = parseHead(received);
    const page = pagesOf(request.host)?.[request.path] ?? notFound;
    const fiber = Effect.runFork(
      Effect.sleep(page.delayMs ?? 0).pipe(
        Effect.andThen(Effect.sync(() => socket.end(responseBytes(page, request.method)))),
      ),
    );
    socket.on("close", () => Effect.runFork(Fiber.interrupt(fiber)));
  });
};

/** Starts the fixture server on 127.0.0.1 and returns its port. The scope stops it. */
export const startFixtureServer = (port: number): Effect.Effect<number, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.callback<{ readonly server: Server; readonly sockets: Set<Socket> }>((resume) => {
      const sockets = new Set<Socket>();
      const server = createServer((socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        serve(socket);
      });
      server.listen(port, "127.0.0.1", () => resume(Effect.succeed({ server, sockets })));
    }),
    ({ server, sockets }) =>
      Effect.callback<void>((resume) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        server.close(() => resume(Effect.void));
      }),
  ).pipe(
    Effect.map(({ server }) => {
      const address: AddressInfo | string | null = server.address();
      return typeof address === "object" && address !== null ? address.port : port;
    }),
  );

/** The page of a host and a path, or the 404 page. */
const pageOf = (host: string, path: string): FixtureResponse => pagesOf(host)?.[path] ?? notFound;

/**
 * A resolver that answers 127.0.0.1 for each fixture host and NXDOMAIN for
 * any other host. Fixture mode thus never reaches another site.
 */
export const fixtureResolverLayer: Layer.Layer<Resolver> = Layer.succeed(Resolver, {
  resolve: (host, family) => {
    if (Str.toLowerCase(host) === privateHost) {
      return Effect.succeed(family === "inet" ? [privateAddress] : []);
    }
    return pagesOf(host) !== undefined
      ? Effect.succeed(family === "inet" ? [loopback] : [])
      : Effect.fail(new ResolverError({ reason: "ENOTFOUND" }));
  },
});

/** A TCP probe that reaches only the fixture address. */
export const fixtureTcpProbeLayer: Layer.Layer<TcpProbe> = Layer.succeed(TcpProbe, {
  probe: (address) =>
    equals(address, loopback)
      ? Effect.void
      : Effect.fail(new TcpProbeError({ reason: "econnrefused" })),
});

const LOOPBACK_TEXT = "127.0.0.1";

/**
 * An HTTP client that answers the fixture sites in memory, for `http` and
 * `https` (a URL without a scheme becomes `https`). A page with a delay holds
 * each read until the receive timeout, as a slow server does.
 */
export const fixtureHttpClientLayer: Layer.Layer<HttpClient> = Layer.succeed(HttpClient, {
  open: (spec) =>
    spec.address !== LOOPBACK_TEXT
      ? Effect.fail(
          new HttpClientError({
            stage: "connect",
            reason: new PosixReason({ name: "econnrefused" }),
          }),
        )
      : Effect.sync(() => {
          const page = pageOf(spec.hostname, Arr.headNonEmpty(Str.split(spec.path, "?")));
          let sent = false;
          return {
            recv: (timeoutMillis: number) =>
              Effect.gen(function* () {
                if (sent) {
                  return yield* new HttpClientError({
                    stage: "recv",
                    reason: new OtherReason({ detail: "closed" }),
                  });
                }
                if (page.delayMs !== undefined) {
                  yield* Effect.sleep(Math.min(page.delayMs, timeoutMillis));
                  if (page.delayMs > timeoutMillis) {
                    return yield* new HttpClientError({
                      stage: "recv",
                      reason: new PosixReason({ name: "timeout" }),
                    });
                  }
                }
                sent = true;
                const body = spec.method === "HEAD" ? new Uint8Array(0) : encoder.encode(page.body);
                const events: ReadonlyArray<ResponseEvent> = [
                  { type: "status", status: page.status },
                  {
                    type: "headers",
                    headers: [
                      ["content-type", encoder.encode(page.contentType)],
                      ["content-length", encoder.encode(String(body.length))],
                    ],
                  },
                  { type: "data", data: body },
                  { type: "done" },
                ];
                return events;
              }),
            close: Effect.void,
          };
        }),
});
