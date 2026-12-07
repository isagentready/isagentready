/**
 * Compares the pages of the web shell with the Phoenix reference.
 *
 *     node apps/web/scripts/compare-phoenix.ts <phoenix-origin> <worker-origin> <out-dir> [--screenshots] [--only=<path part>] [--routes=<file>]
 *
 * `--routes=<file>` reads the routes from a JSON file (`[{ "path": "/en/scan/x", "accept"?: "..." }]`)
 * instead of the routes of the shell. A page unit uses it for its own pages and data.
 *
 * `--only=/tools` compares only the routes whose path contains `/tools`.
 * For each route and locale, the script fetches both servers and compares the status, the redirect
 * target, the response headers (with the allowlist below), the head after normalization, the
 * visible text, the heading outline, the links and the JSON-LD. With `--screenshots`, it also
 * compares a screenshot at desktop and mobile width in the light and dark themes. The script
 * writes `report.json` and `report.md` to the output folder.
 *
 * With `--rankings`, the script compares the states of the rankings and compare pages instead.
 * Both servers then need the synthetic rows of `apps/web/scripts/rankings-seed.exs`
 * (docs/architecture/rankings-pages.md, "Proof of equal pages").
 *
 * The script needs both servers. It is not part of a test lane.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { PNG } from "pngjs";
import { pageFacts, relative, type PageFacts } from "./page-facts.ts";
import { pixelDifference } from "./pixels.ts";

type Route = { readonly path: string; readonly accept?: string };

const blogSlugs = [
  "what-is-webmcp-and-why-your-website-needs-it",
  "anthropics-ai-exposure-index-what-real-world-usage-data-means-for-your-website",
  "content-negotiation-for-ai-agents-why-sentry-serves-markdown-over-html",
];

const localeRoutes = (locale: string): ReadonlyArray<Route> => [
  { path: `/${locale}/` },
  { path: `/${locale}` },
  { path: `/${locale}/about` },
  { path: `/${locale}/contact` },
  { path: `/${locale}/privacy` },
  ...[
    "",
    "?recovery=1",
    "/access",
    "/email/verify",
    "/recovery",
    "/00000000-0000-4000-8000-000000000001",
    "/00000000-0000-4000-8000-000000000001/legacy-access",
  ].map((suffix) => ({ path: `/${locale}/monitoring${suffix}` })),
  { path: `/${locale}/developers` },
  { path: `/${locale}/methodology` },
  { path: `/${locale}/methodology/checkpoints/1.1` },
  { path: `/${locale}/methodology/checkpoints/ia.robots-txt` },
  { path: `/${locale}/methodology/checkpoints/ia.webmcp-imperative` },
  { path: `/${locale}/methodology/checkpoints/no-such-checkpoint` },
  { path: `/${locale}/blog` },
  { path: `/${locale}/blog?tag=seo` },
  ...blogSlugs.map((slug) => ({ path: `/${locale}/blog/${slug}` })),
  { path: `/${locale}/blog/unknown-post` },
  { path: `/${locale}/feed.xml` },
  { path: `/${locale}/tools` },
  { path: `/${locale}/tools/robots-txt-tester` },
  { path: `/${locale}/tools/llms-txt-generator` },
  { path: `/${locale}/tools/structured-data-validator` },
  { path: `/${locale}/no-such-page` },
  { path: `/${locale}/about`, accept: "text/markdown" },
  { path: `/${locale}/`, accept: "text/markdown" },
];

const routes: ReadonlyArray<Route> = [
  { path: "/" },
  { path: "/", accept: "text/markdown" },
  { path: "/rankings" },
  { path: "/de/about" },
  { path: "/foo/bar" },
  { path: "/.well-known/unknown" },
  { path: "/feed.xml" },
  { path: "/sitemap.xml" },
  { path: "/sitemaps/pages.xml" },
  { path: "/robots.txt" },
  { path: "/llms.txt" },
  { path: "/site.webmanifest" },
  { path: "/health" },
  ...localeRoutes("en"),
  ...localeRoutes("nl"),
];

const rankingsLocaleRoutes = (locale: string): ReadonlyArray<Route> => [
  { path: `/${locale}/rankings` },
  { path: `/${locale}/rankings?page=2` },
  { path: `/${locale}/rankings?page=3` },
  { path: `/${locale}/rankings?page=4` },
  { path: `/${locale}/rankings?page=abc` },
  { path: `/${locale}/rankings?sort=score_asc` },
  { path: `/${locale}/rankings?sort=domain` },
  { path: `/${locale}/rankings?sort=newest` },
  { path: `/${locale}/rankings?grade=high` },
  { path: `/${locale}/rankings?grade=mid&sort=domain` },
  { path: `/${locale}/rankings?category=protocols` },
  { path: `/${locale}/rankings?category=security&page=2` },
  { path: `/${locale}/rankings?search=site-1` },
  { path: `/${locale}/rankings?search=zzzz` },
  { path: `/${locale}/rankings?search=%25_o` },
  { path: `/${locale}/rankings?sort=evil&category=evil&grade=evil` },
  { path: `/${locale}/rankings/finance` },
  { path: `/${locale}/rankings/finance?sort=domain` },
  { path: `/${locale}/rankings/news?page=2` },
  { path: `/${locale}/rankings/no-such-industry` },
  { path: `/${locale}/compare` },
  { path: `/${locale}/compare/site-01.example` },
  { path: `/${locale}/compare/site-01.example/site-01.example` },
  { path: `/${locale}/compare/not-a-domain/site-01.example` },
  { path: `/${locale}/compare/site-01.example/never-scanned.example` },
];

const rankingsRoutes: ReadonlyArray<Route> = [
  ...rankingsLocaleRoutes("en"),
  ...rankingsLocaleRoutes("nl"),
];

/** Headers that differ by design. Each entry has its reason in `docs/development/web-pages.md`. */
const ignoredHeaders = new Set([
  "date",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "content-encoding",
  "x-request-id",
  "set-cookie",
  "etag",
  "accept-ranges",
  "last-modified",
  "server",
  "vary",
  "cf-ray",
  "content-security-policy",
]);

/** The CSP without the per-response nonce and the LiveView socket origins of Phoenix. */
const normalizedCsp = (value: string | null): string | null =>
  value?.replace(/'nonce-[^']+'/, "'nonce'").replace(/ wss?:\/\/[^ ;]+/g, "") ?? null;

type Fetched = {
  readonly status: number;
  readonly location: string | null;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
};

/** The compared headers. The CSP loses the parts that differ by design. */
const comparedHeaders = (headers: Headers): Readonly<Record<string, string>> => {
  const kept = Object.fromEntries(
    [...headers.entries()].filter(([name]) => !ignoredHeaders.has(name)),
  );
  const csp = normalizedCsp(headers.get("content-security-policy"));
  return csp === null ? kept : { ...kept, "content-security-policy": csp };
};

const request = (origin: string, route: Route): Promise<Response> =>
  fetch(`${origin}${route.path}`, {
    redirect: "manual",
    headers: { accept: route.accept ?? "text/html", "accept-language": "nl-NL,nl;q=0.9,en;q=0.8" },
    signal: AbortSignal.timeout(60_000),
  });

/** A dev server can drop a connection while it reloads, so a failed request runs one more time. */
const fetchRoute = async (origin: string, route: Route): Promise<Fetched> => {
  const response = await request(origin, route).catch(async () => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return request(origin, route);
  });
  const location = response.headers.get("location");
  return {
    status: response.status,
    location: location === null ? null : relative(location, origin),
    headers: comparedHeaders(response.headers),
    body: await response.text(),
  };
};

type Difference = {
  readonly route: string;
  readonly aspect: string;
  readonly phoenix: unknown;
  readonly worker: unknown;
};

const differ = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) !== JSON.stringify(right);

/** JSON with sorted keys. Jason and JavaScript order the keys of an object in another way. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .toSorted(([left], [right]) => (left < right ? -1 : 1))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  return value;
};

const stableJsonLd = (facts: PageFacts): string => JSON.stringify(canonical(facts.jsonLd));

const compareFacts = (
  route: string,
  phoenix: PageFacts,
  worker: PageFacts,
): ReadonlyArray<Difference> => {
  const aspects: ReadonlyArray<readonly [string, unknown, unknown]> = [
    ["lang", phoenix.lang, worker.lang],
    ["title", phoenix.title, worker.title],
    ["meta", phoenix.meta, worker.meta],
    ["head links", phoenix.links, worker.links],
    ["json-ld", stableJsonLd(phoenix), stableJsonLd(worker)],
    ["text", phoenix.text, worker.text],
    ["headings", phoenix.headings, worker.headings],
    ["links", phoenix.anchors, worker.anchors],
  ];
  return aspects
    .filter(([, left, right]) => differ(left, right))
    .map(([aspect, left, right]) => ({ route, aspect, phoenix: left, worker: right }));
};

const headerDifferences = (
  route: string,
  phoenix: Fetched,
  worker: Fetched,
): ReadonlyArray<Difference> => {
  const names = [
    ...new Set([...Object.keys(phoenix.headers), ...Object.keys(worker.headers)]),
  ].toSorted();
  return names
    .filter((name) => phoenix.headers[name] !== worker.headers[name])
    .map((name) => ({
      route,
      aspect: `header ${name}`,
      phoenix: phoenix.headers[name] ?? null,
      worker: worker.headers[name] ?? null,
    }));
};

const isHtml = (fetched: Fetched): boolean =>
  (fetched.headers["content-type"] ?? "").startsWith("text/html");

type Shot = { readonly route: string; readonly view: string; readonly ratio: number };

const viewports = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "mobile", width: 390, height: 844 },
] as const satisfies ReadonlyArray<{
  readonly name: string;
  readonly width: number;
  readonly height: number;
}>;

const screenshot = async (
  browser: Browser,
  url: string,
  viewport: (typeof viewports)[number],
  theme: "light" | "dark",
): Promise<PNG> => {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: theme,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "networkidle" });
  await page.addStyleTag({
    content:
      "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}",
  });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const buffer = await page.screenshot({ fullPage: false });
  await context.close();
  return PNG.sync.read(buffer);
};

const compareShots = async (
  browser: Browser,
  phoenixOrigin: string,
  workerOrigin: string,
  route: string,
  outDir: string,
): Promise<ReadonlyArray<Shot>> => {
  const shots: Array<Shot> = [];
  for (const viewport of viewports) {
    for (const theme of ["light", "dark"] as const) {
      const left = await screenshot(browser, `${phoenixOrigin}${route}`, viewport, theme);
      const right = await screenshot(browser, `${workerOrigin}${route}`, viewport, theme);
      const { ratio, diff } = pixelDifference(left, right);
      const view = `${viewport.name}-${theme}`;
      shots.push({ route, view, ratio });
      if (ratio > 0.005) {
        const name = `${route.replace(/[^a-z0-9]+/gi, "_")}-${view}`;
        await writeFile(path.join(outDir, `${name}-phoenix.png`), PNG.sync.write(left));
        await writeFile(path.join(outDir, `${name}-worker.png`), PNG.sync.write(right));
        await writeFile(path.join(outDir, `${name}-diff.png`), PNG.sync.write(diff));
      }
    }
  }
  return shots;
};

type RouteResult = {
  readonly differences: ReadonlyArray<Difference>;
  /** The path of an HTML page with the status 200, for the screenshots. */
  readonly page: string | null;
};

const fieldDifferences = (
  label: string,
  phoenix: Fetched,
  worker: Fetched,
): ReadonlyArray<Difference> =>
  (
    [
      ["status", phoenix.status, worker.status],
      ["location", phoenix.location, worker.location],
    ] as const
  )
    .filter(([, left, right]) => left !== right)
    .map(([aspect, left, right]) => ({ route: label, aspect, phoenix: left, worker: right }));

const bodyDifferences = async (
  label: string,
  phoenix: Fetched,
  worker: Fetched,
  origins: readonly [string, string],
): Promise<ReadonlyArray<Difference>> => {
  if (!isHtml(phoenix) || !isHtml(worker)) {
    return phoenix.body === worker.body
      ? []
      : [
          {
            route: label,
            aspect: "body",
            phoenix: phoenix.body.slice(0, 400),
            worker: worker.body.slice(0, 400),
          },
        ];
  }
  const [left, right] = await Promise.all([
    pageFacts(phoenix.body, origins[0]),
    pageFacts(worker.body, origins[1]),
  ]);
  return compareFacts(label, left, right);
};

/** A screenshot compares an HTML page with the status 200 and the default `Accept`. */
const isScreenshotPage = (route: Route, phoenix: Fetched): boolean =>
  [isHtml(phoenix), phoenix.status === 200, route.accept === undefined].every(Boolean);

const compareRoute = async (
  route: Route,
  origins: readonly [string, string],
): Promise<RouteResult> => {
  const label = route.accept === undefined ? route.path : `${route.path} (${route.accept})`;
  const [phoenix, worker] = await Promise.all([
    fetchRoute(origins[0], route),
    fetchRoute(origins[1], route),
  ]);
  const screenshot = isScreenshotPage(route, phoenix);
  return {
    differences: [
      ...fieldDifferences(label, phoenix, worker),
      ...headerDifferences(label, phoenix, worker),
      ...(await bodyDifferences(label, phoenix, worker, origins)),
    ],
    page: screenshot ? route.path : null,
  };
};

const allShots = async (
  pages: ReadonlyArray<string>,
  origins: readonly [string, string],
  outDir: string,
): Promise<ReadonlyArray<Shot>> => {
  const browser = await chromium.launch();
  const shots: Array<Shot> = [];
  for (const page of pages) {
    // A failed page load is a result of its own, so one route does not stop the run.
    shots.push(
      ...(await compareShots(browser, origins[0], origins[1], page, outDir).catch(
        (error: unknown): ReadonlyArray<Shot> => [
          { route: page, view: `failed: ${String(error).slice(0, 120)}`, ratio: 1 },
        ],
      )),
    );
  }
  await browser.close();
  return shots;
};

const isRoute = (value: unknown): value is Route =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "path") === "string" &&
  ["string", "undefined"].includes(typeof Reflect.get(value, "accept"));

/** The routes of `--routes=<file>`, or the routes of the shell. */
const selectedRoutes = async (): Promise<ReadonlyArray<Route>> => {
  const option = process.argv.find((arg) => arg.startsWith("--routes="));
  if (option === undefined) {
    return routes;
  }
  const parsed: unknown = JSON.parse(await readFile(option.slice("--routes=".length), "utf8"));
  return Array.isArray(parsed) ? parsed.filter(isRoute) : [];
};

const report = (
  differences: ReadonlyArray<Difference>,
  shots: ReadonlyArray<Shot>,
  count: number,
): string =>
  [
    "# Phoenix and Worker comparison",
    "",
    `Routes: ${count}. Differences: ${differences.length}.`,
    "",
    ...differences.map(
      (difference) =>
        `- \`${difference.route}\` ${difference.aspect}: Phoenix \`${JSON.stringify(difference.phoenix).slice(0, 300)}\`, Worker \`${JSON.stringify(difference.worker).slice(0, 300)}\``,
    ),
    "",
    "## Screenshots",
    "",
    ...shots.map(
      (shot) =>
        `- \`${shot.route}\` ${shot.view}: ${(shot.ratio * 100).toFixed(2)}% different pixels`,
    ),
    "",
  ].join("\n");

const main = async (): Promise<void> => {
  const [
    phoenixOrigin = "http://localhost:4417",
    workerOrigin = "http://localhost:1337",
    outDir = "compare-report",
  ] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  const origins = [phoenixOrigin, workerOrigin] as const;
  await mkdir(outDir, { recursive: true });
  const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length);
  const results: Array<RouteResult> = [];
  const set = process.argv.includes("--rankings") ? rankingsRoutes : await selectedRoutes();
  const compared = set.filter((item) => only === undefined || item.path.includes(only));
  for (const route of compared) {
    results.push(await compareRoute(route, origins));
  }
  const differences = results.flatMap((result) => result.differences);
  const pages = results.flatMap((result) => (result.page === null ? [] : [result.page]));
  const shots = process.argv.includes("--screenshots")
    ? await allShots(pages, origins, outDir)
    : [];
  await writeFile(
    path.join(outDir, "report.json"),
    JSON.stringify({ differences, shots }, null, 2),
  );
  await writeFile(path.join(outDir, "report.md"), report(differences, shots, compared.length));
  process.stdout.write(
    `${differences.length} differences, ${shots.length} screenshot comparisons\n`,
  );
};

await main();
