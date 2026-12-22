import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import Stack from "../../alchemy.run.ts";
import { startGate } from "./support/gate.ts";
import { internalHeaders } from "./support/internal.ts";
import {
  cancelScan,
  getScan,
  postForm,
  postFormToHost,
  postJson,
  postScan,
} from "./support/scanClient.ts";

/**
 * The free tools in local workerd and Docker: the internal endpoints of the
 * API Worker, the tool runner container and the quota counters. Each fetch
 * goes to a local fixture site inside the tool runner container
 * (`*.fixture.test`).
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const gateScope = Scope.makeUnsafe();
const hourMs = Duration.toMillis("1 hour");

const context = beforeAll(
  Effect.gen(function* () {
    const gate = yield* startGate.pipe(Scope.provide(gateScope));
    // A future hour keeps workerd alarms from deleting a frozen bucket.
    const boundary = (Math.floor((yield* Clock.currentTimeMillis) / hourMs) + 2) * hourMs;
    yield* gate.setQuotaTime(boundary - 1);
    const clockConfig = ConfigProvider.fromUnknown({ TEST_QUOTA_CLOCK_PORT: String(gate.port) });
    const { apiUrl, websiteUrl } = yield* deploy(Stack).pipe(
      Effect.provide(ConfigProvider.layerAdd(clockConfig, { asPrimary: true })),
    );
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { apiUrl, websiteUrl, gate, boundary };
  }),
  { timeout: 900_000 },
);
afterAll(destroy(Stack).pipe(Effect.ensuring(Scope.close(gateScope, Exit.void))), {
  timeout: 300_000,
});

/** A tool endpoint, called as the web Worker calls it: with the address of a visitor. */
const tool = (apiUrl: string, path: string, body: unknown, ip: string) =>
  Effect.flatMap(internalHeaders, (headers) =>
    postJson(`${apiUrl}/internal/tools/${path}`, body, { ...headers, "cf-connecting-ip": ip }),
  );

type Reply = Effect.Success<ReturnType<typeof tool>>;

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/** The answer of a fetch run that did not start: no runner was ready within the start wait. */
const isBusy = (reply: Reply): boolean => {
  const failure = reply.body["failure"];
  return (
    reply.status === 503 &&
    reply.body["_tag"] === "Failed" &&
    typeof failure === "object" &&
    failure !== null &&
    "_tag" in failure &&
    failure._tag === "ToolsBusy"
  );
};

/**
 * Each fetch run starts a new container. On a loaded machine a start can
 * take longer than the start wait of 20 s; the run then answers busy. A
 * busy answer starts no run and spends no unit (the quota test counts it),
 * so a test about something else may ask again. At most 5 tries.
 */
const runTool = (
  apiUrl: string,
  path: string,
  body: unknown,
  ip: string,
  busy?: Ref.Ref<number>,
): Effect.Effect<Reply> =>
  tool(apiUrl, path, body, ip).pipe(
    Effect.tap((reply) =>
      busy === undefined || !isBusy(reply) ? Effect.void : Ref.update(busy, (count) => count + 1),
    ),
    Effect.repeat({ while: isBusy, times: 4 }),
  );

/** The gate path of each runner (`support/gate.ts`). */
const gatePaths = { scan: "/", tool: "/tool-runner" } as const;

/** Waits until a container of the runner asked the gate more than `before` times. */
const runnerStarted = (
  gate: { readonly asked: (path: string) => Effect.Effect<number> },
  runner: keyof typeof gatePaths,
  before: number,
): Effect.Effect<number> =>
  gate.asked(gatePaths[runner]).pipe(
    Effect.repeat({ until: (count) => count > before, schedule: Schedule.spaced("200 millis") }),
    Effect.timeoutOrElse({
      duration: "2 minutes",
      orElse: () => Effect.die(`the ${runner} runner never asked the gate`),
    }),
  );

test(
  "each tool runs against a fixture site",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const robots = yield* runTool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "http://tools.fixture.test/private/x", path: null },
      "198.51.100.10",
    );
    expect(robots.status).toBe(200);
    expect(robots.body).toMatchObject({ _tag: "Completed", result: { path: "/private/x" } });
    expect(robots.body["result"]).toMatchObject({
      verdicts: expect.arrayContaining([
        expect.objectContaining({ agent: "GPTBot", access: "disallow" }),
      ]),
    });

    const draft = yield* runTool(
      apiUrl,
      "llms-txt-generator/draft",
      { url: "http://tools.fixture.test", pagesLabel: "Pages" },
      "198.51.100.10",
    );
    expect(draft.status).toBe(200);
    expect(draft.body).toMatchObject({
      _tag: "Completed",
      result: { fields: { name: "Tools Fixture Shop" }, linkCount: 2 },
    });

    const page = yield* runTool(
      apiUrl,
      "structured-data-validator/fetch",
      { url: "http://tools.fixture.test/" },
      "198.51.100.10",
    );
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({
      _tag: "Completed",
      result: { report: { types: ["Organization", "Product"] } },
    });

    const pasted = yield* tool(
      apiUrl,
      "robots-txt-tester/paste",
      { body: "User-agent: *\nDisallow: /", path: "/a" },
      "198.51.100.10",
    );
    expect(pasted.status).toBe(200);
    const json = yield* tool(
      apiUrl,
      "structured-data-validator/paste",
      { body: "{" },
      "198.51.100.10",
    );
    expect(json.body).toMatchObject({
      _tag: "Completed",
      result: { report: { blocks: [{ status: "invalid_json" }] } },
    });
  }),
);

test(
  "a name that resolves to a private address is refused, and the input checks come first",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const refused = yield* runTool(
      apiUrl,
      "structured-data-validator/fetch",
      { url: "http://private.fixture.test/" },
      "198.51.100.11",
    );
    expect([refused.status, refused.body]).toEqual([
      502,
      { _tag: "Failed", failure: { _tag: "Unreachable" } },
    ]);
    const invalid = yield* tool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "http://10.0.0.1/", path: null },
      "198.51.100.11",
    );
    expect([invalid.status, invalid.body]).toEqual([
      422,
      { _tag: "Failed", failure: { _tag: "InvalidTarget" } },
    ]);
  }),
);

test(
  "the quota stops a fetch run and gives the retry time, and a busy answer spends no unit",
  Effect.gen(function* () {
    const { apiUrl, gate, boundary } = yield* context;
    yield* gate.setQuotaTime(boundary - 1);
    const busy = yield* Ref.make(0);
    const run = runTool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: null },
      "198.51.100.12",
      busy,
    );
    // The lane sets 6 fetches per address and hour (`TOOL_FETCH_LIMIT_PER_IP`).
    const allowed = yield* Effect.all(Arr.makeBy(6, () => run));
    expect(Arr.map(allowed, (response) => response.status)).toEqual([200, 200, 200, 200, 200, 200]);
    const refused = yield* tool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: null },
      "198.51.100.12",
    );
    expect(refused.status).toBe(429);
    expect(refused.body).toMatchObject({ _tag: "Failed", failure: { _tag: "ToolRateLimited" } });
    expect(refused.headers["retry-after"]).toBe("1");
    // Six runs passed after every busy answer, so none of the busy answers spent a unit.
    yield* Effect.logInfo("Busy answers before the quota").pipe(
      Effect.annotateLogs({ busy: yield* Ref.get(busy) }),
    );
    yield* gate.setQuotaTime(boundary);
    const reset = yield* run;
    expect(reset.status).toBe(200);
    expect(reset.body).toMatchObject({ _tag: "Completed" });
  }),
);

test(
  "PROOF A control: a waiting tool run with a free scanner, must PASS",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const reply = yield* runTool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: "/wait-for-scanner" },
      "198.51.100.40",
    );
    expect(reply.status).toBe(200);
  }),
);

/**
 * The gate stays closed for the scan runner, so the scans cannot end during the tool run. The
 * first scan holds the only slot of the scanner (`SCAN_RUNNER_CAPACITY`), and the other scans
 * wait for it. A container that is not ready uses no attempt of the scan, and the scan keeps
 * its slot for 40 tries. Thus a slow start of the tool runner cannot outlast the scans, and a
 * tool run that waits for the scanner cannot complete.
 */
test(
  "a tool run completes while slow scans hold the scanner",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    yield* gate.closeOnly(gatePaths.scan);
    const before = yield* gate.asked(gatePaths.scan);
    const scans = yield* Effect.all(
      Arr.makeBy(4, (index) => postScan(apiUrl, `slow-${index}.fixture.test`)),
      { concurrency: "unbounded" },
    );
    expect(Arr.map(scans, (scan) => scan.status)).toEqual([202, 202, 202, 202]);
    // The container of a scan starts after the scan got the slot.
    yield* runnerStarted(gate, "scan", before);
    const robots = yield* runTool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: null },
      "198.51.100.13",
    );
    expect(robots.status).toBe(200);
    // The tool run finished before any slow scan.
    const busy = yield* Effect.all(
      Arr.makeBy(4, (index) => getScan(apiUrl, `slow-${index}.fixture.test`)),
    );
    expect(Arr.map(busy, (scan) => scan.status)).toEqual([202, 202, 202, 202]);
    // The scans would hold the scanner for the next tests: cancel them.
    yield* Effect.forEach(
      scans,
      (scan) => cancelScan(apiUrl, textOf(scan.body["id"]), textOf(scan.body["cancel_token"])),
      { discard: true },
    );
  }).pipe(Effect.ensuring(Effect.flatMap(context, ({ gate }) => gate.open))),
);

/**
 * The gate stays closed for the scan runner, so the scans cannot end during the tool run. The
 * first scan holds the only slot of the scanner (`SCAN_RUNNER_CAPACITY`), and the other scans
 * wait for it. A container that is not ready uses no attempt of the scan, and the scan keeps
 * its slot for 40 tries. Thus a slow start of the tool runner cannot outlast the scans, and a
 * tool run that waits for the scanner cannot complete.
 */
test(
  "PROOF B new test, tool start stalled 70 s, must PASS",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    yield* gate.closeOnly(gatePaths.scan);
    const before = yield* gate.asked(gatePaths.scan);
    const scans = yield* Effect.all(
      Arr.makeBy(4, (index) => postScan(apiUrl, `slow-${20 + index}.fixture.test`)),
      { concurrency: "unbounded" },
    );
    expect(Arr.map(scans, (scan) => scan.status)).toEqual([202, 202, 202, 202]);
    // The container of a scan starts after the scan got the slot.
    yield* runnerStarted(gate, "scan", before);
    yield* gate.closeToolsFor(70000);
    const robots = yield* runTool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: null },
      "198.51.100.41",
    );
    expect(robots.status).toBe(200);
    // The tool run finished before any slow scan.
    const busy = yield* Effect.all(
      Arr.makeBy(4, (index) => getScan(apiUrl, `slow-${20 + index}.fixture.test`)),
    );
    expect(Arr.map(busy, (scan) => scan.status)).toEqual([202, 202, 202, 202]);
    // The scans would hold the scanner for the next tests: cancel them.
    yield* Effect.forEach(
      scans,
      (scan) => cancelScan(apiUrl, textOf(scan.body["id"]), textOf(scan.body["cancel_token"])),
      { discard: true },
    );
  }).pipe(Effect.ensuring(Effect.flatMap(context, ({ gate }) => gate.open))),
);

test(
  "PROOF D old test, tool start stalled 32 s, must FAIL with 404",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    const scans = yield* Effect.all(
      Arr.makeBy(4, (index) => postScan(apiUrl, `slow-${60 + index}.fixture.test`)),
      { concurrency: "unbounded" },
    );
    expect(Arr.map(scans, (scan) => scan.status)).toEqual([202, 202, 202, 202]);
    yield* gate.closeToolsFor(32000);
    const robots = yield* runTool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: null },
      "198.51.100.43",
    );
    expect(robots.status).toBe(200);
    // The tool run finished before any slow scan: each holds the scanner until its deadline,
    // three attempts each.
    const busy = yield* Effect.all(
      Arr.makeBy(4, (index) => getScan(apiUrl, `slow-${60 + index}.fixture.test`)),
    );
    expect(Arr.map(busy, (scan) => scan.status)).toEqual([202, 202, 202, 202]);
    // The scans would hold the scanner for the next tests: cancel them.
    yield* Effect.forEach(
      scans,
      (scan) => cancelScan(apiUrl, textOf(scan.body["id"]), textOf(scan.body["cancel_token"])),
      { discard: true },
    );
  }),
);

/**
 * The gate stays closed for the scan runner, so the scans cannot end during the tool run. The
 * first scan holds the only slot of the scanner (`SCAN_RUNNER_CAPACITY`), and the other scans
 * wait for it. A container that is not ready uses no attempt of the scan, and the scan keeps
 * its slot for 40 tries. Thus a slow start of the tool runner cannot outlast the scans, and a
 * tool run that waits for the scanner cannot complete.
 */
test(
  "PROOF C new test, tool run waits for the scanner, must FAIL with 503",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    yield* gate.closeOnly(gatePaths.scan);
    const before = yield* gate.asked(gatePaths.scan);
    const scans = yield* Effect.all(
      Arr.makeBy(4, (index) => postScan(apiUrl, `slow-${40 + index}.fixture.test`)),
      { concurrency: "unbounded" },
    );
    expect(Arr.map(scans, (scan) => scan.status)).toEqual([202, 202, 202, 202]);
    // The container of a scan starts after the scan got the slot.
    yield* runnerStarted(gate, "scan", before);
    const robots = yield* runTool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: "/wait-for-scanner" },
      "198.51.100.42",
    );
    expect(robots.status).toBe(200);
    // The tool run finished before any slow scan.
    const busy = yield* Effect.all(
      Arr.makeBy(4, (index) => getScan(apiUrl, `slow-${40 + index}.fixture.test`)),
    );
    expect(Arr.map(busy, (scan) => scan.status)).toEqual([202, 202, 202, 202]);
    // The scans would hold the scanner for the next tests: cancel them.
    yield* Effect.forEach(
      scans,
      (scan) => cancelScan(apiUrl, textOf(scan.body["id"]), textOf(scan.body["cancel_token"])),
      { discard: true },
    );
  }).pipe(Effect.ensuring(Effect.flatMap(context, ({ gate }) => gate.open))),
);

test(
  "a tool run without a ready runner says the tools are busy and gives the unit back",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    yield* gate.close;
    const busy = yield* tool(
      apiUrl,
      "structured-data-validator/fetch",
      { url: "tools.fixture.test" },
      "198.51.100.14",
    ).pipe(Effect.ensuring(gate.open));
    expect([busy.status, busy.body]).toEqual([
      503,
      { _tag: "Failed", failure: { _tag: "ToolsBusy" } },
    ]);
    expect(busy.headers["retry-after"]).toBe("60");
    // The unit came back: all 6 fetches of the address are still free.
    const runs = yield* Effect.all(
      Arr.makeBy(6, () =>
        runTool(
          apiUrl,
          "structured-data-validator/fetch",
          { url: "tools.fixture.test" },
          "198.51.100.14",
        ),
      ),
    );
    expect(Arr.map(runs, (response) => response.status)).toEqual([200, 200, 200, 200, 200, 200]);
  }),
);

const htmlOf = (body: Readonly<Record<string, unknown>>): string => {
  const text = body["text"];
  return typeof text === "string" ? text : "";
};

/**
 * A tool page posted without JavaScript, from the address of a visitor. A
 * page that says the tools are busy started no run and spent no unit, so it
 * is posted again, at most 5 times (see `runTool`).
 */
const page = (
  websiteUrl: string,
  path: string,
  fields: Readonly<Record<string, string>>,
  ip: string,
) =>
  Effect.map(
    postForm(`${websiteUrl}/en/tools/${path}`, fields, { "cf-connecting-ip": ip }),
    (response) => ({ status: response.status, html: htmlOf(response.body) }),
  ).pipe(
    Effect.repeat({
      while: (result) => Str.includes("The free tools are busy.")(result.html),
      times: 4,
    }),
  );

test(
  "each tool page renders the result of a fixture site on the server",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const robots = yield* page(
      websiteUrl,
      "robots-txt-tester",
      { _action: "fetch", "fetch[url]": "tools.fixture.test", "fetch[path]": "/private" },
      "198.51.100.20",
    );
    expect(robots.status).toBe(200);
    expect(robots.html).toContain('id="robots-result"');
    expect(robots.html).toContain("Rules from tools.fixture.test/robots.txt.");
    expect(robots.html).toContain("Disallow: /private");

    const llms = yield* page(
      websiteUrl,
      "llms-txt-generator",
      { _action: "fetch", "fetch[url]": "http://tools.fixture.test" },
      "198.51.100.20",
    );
    expect(llms.html).toContain('id="llms-source"');
    expect(llms.html).toContain("# Tools Fixture Shop");
    expect(llms.html).toContain('download="llms.txt"');

    const hostile = yield* page(
      websiteUrl,
      "structured-data-validator",
      { _action: "fetch", "fetch[url]": "hostile.fixture.test" },
      "198.51.100.20",
    );
    expect(hostile.html).toContain('id="schema-result"');
    expect(hostile.html).toContain("&lt;/script&gt;&lt;img src=x onerror=alert(5)&gt;");
    expect(hostile.html).not.toContain("<img src=x");
    expect(hostile.html).not.toContain(String.fromCodePoint(0x20_2e));
  }),
);

test(
  "a tool page refuses a private address and shows the quota",
  Effect.gen(function* () {
    const { websiteUrl, gate, boundary } = yield* context;
    const pageBoundary = boundary + hourMs;
    yield* gate.setQuotaTime(pageBoundary - 1);
    const refused = yield* page(
      websiteUrl,
      "robots-txt-tester",
      { _action: "fetch", "fetch[url]": "private.fixture.test", "fetch[path]": "" },
      "198.51.100.21",
    );
    expect(refused.html).toContain(
      "We could not reach private.fixture.test. Check the domain and try again.",
    );
    const run = page(
      websiteUrl,
      "structured-data-validator",
      { _action: "fetch", "fetch[url]": "tools.fixture.test" },
      "198.51.100.22",
    );
    const allowed = yield* Effect.all(Arr.makeBy(6, () => run));
    for (const response of allowed) {
      expect(response.html).toContain('id="schema-result"');
    }
    const limited = yield* run;
    expect(limited.html).toMatch(
      /You(?:&#x27;|')ve reached the limit for the free tools\. Please try again in 1 minute\./,
    );
    yield* gate.setQuotaTime(pageBoundary);
    expect((yield* run).html).toContain('id="schema-result"');
  }),
);

test(
  "a post from another origin runs no tool",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const response = yield* postForm(
      `${websiteUrl}/en/tools/robots-txt-tester`,
      { _action: "paste", "paste[body]": "User-agent: *\nDisallow: /", "paste[path]": "" },
      { origin: "https://evil.example", "cf-connecting-ip": "198.51.100.23" },
    );
    const html = htmlOf(response.body);
    expect(html).not.toContain('id="robots-result"');
    expect(html).toContain("The robots.txt request failed. Please try again.");
  }),
);

test(
  "one address runs one fetch at a time, so it cannot hold every tool runner",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    // With the gate closed, the first run holds the lease of its address while its
    // container waits at the gate.
    yield* gate.close;
    const before = yield* gate.asked(gatePaths.tool);
    const first = yield* Effect.forkChild(
      tool(
        apiUrl,
        "structured-data-validator/fetch",
        { url: "tools.fixture.test" },
        "198.51.100.30",
      ),
    );
    // The container asks the gate after the run took the lease.
    yield* runnerStarted(gate, "tool", before);
    const second = yield* tool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: null },
      "198.51.100.30",
    );
    // The lease refused the second run at once: the first run still waits at the gate.
    const firstDone = yield* Effect.sync(() => first.pollUnsafe() !== undefined);
    yield* gate.open;
    expect([second.status, second.body]).toEqual([
      503,
      { _tag: "Failed", failure: { _tag: "ToolsBusy" } },
    ]);
    expect(firstDone).toBe(false);
    const other = yield* runTool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: null },
      "198.51.100.31",
    );
    expect(other.status).toBe(200);
    // The first run completes, or answers busy when its start wait ended before the gate opened.
    expect([200, 503]).toContain((yield* Fiber.join(first)).status);
    // The lease ends with the run.
    const after = yield* runTool(
      apiUrl,
      "robots-txt-tester/fetch",
      { url: "tools.fixture.test", path: null },
      "198.51.100.30",
    );
    expect(after.status).toBe(200);
  }),
);

test(
  "a post on the WebMCP Audit host runs no tool and redirects",
  Effect.gen(function* () {
    const { websiteUrl, gate } = yield* context;
    const before = yield* gate.asked(gatePaths.tool);
    const response = yield* postFormToHost(
      `${websiteUrl}/en/tools/structured-data-validator`,
      "webmcpaudit.com",
      { _action: "fetch", "fetch[url]": "tools.fixture.test" },
      { "cf-connecting-ip": "198.51.100.32" },
    );
    expect(response).toEqual({
      status: 302,
      location: "https://isagentready.com/en/tools/structured-data-validator",
    });
    // No container of the tool runner started for the post.
    expect(yield* gate.asked(gatePaths.tool)).toBe(before);
  }),
);
