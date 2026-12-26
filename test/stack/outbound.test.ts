import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import Stack from "../../alchemy.run.ts";
import { containerMemory, runningContainersOf } from "./support/docker.ts";
import { internalHeaders } from "./support/internal.ts";
import { startGate } from "./support/gate.ts";
import { postJson, postScan, request, waitForResult } from "./support/scanClient.ts";

/**
 * The outbound runner in local workerd and Docker: the host object, its
 * purposes and the container. Each request goes to a relay host
 * (`<name>.relay.fixture.test`), which the container sends to the gate on
 * the test machine. The lane sets a warm window of 4 seconds, so a test can
 * see the alarm destroy the instance.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    const gate = yield* startGate.pipe(Scope.provide(gateScope));
    const { apiUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { apiUrl, gate };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.andThen(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

const HOST = "OutboundRunnerHost";

/** One call of the monitoring code of a purpose, through the test route of the Worker. */
const outbound = (apiUrl: string, purpose: string, url: string) =>
  Effect.gen(function* () {
    const reply = yield* postJson(
      `${apiUrl}/internal/test/outbound/${purpose}`,
      { url },
      yield* internalHeaders,
    );
    return {
      httpStatus: reply.status,
      status: reply.body["status"],
      failure: reply.body["failure"],
    };
  });

/** The numbers of a stats field. A missing field or a field that is not a list fails the test. */
const numbers = (field: string, value: unknown): ReadonlyArray<number> => {
  expect(Arr.isArray(value), `the stats field ${field} is a list`).toBe(true);
  return Arr.isArray(value)
    ? Arr.filter(value, (item): item is number => typeof item === "number")
    : [];
};

/** The measured times of the host object. */
const hostStats = (apiUrl: string) =>
  Effect.gen(function* () {
    const reply = yield* request(
      "GET",
      `${apiUrl}/internal/test/outbound/stats`,
      yield* internalHeaders,
    );
    expect(reply.status).toBe(200);
    return {
      starts: numbers("starts", reply.body["starts"]),
      failedStarts: numbers("failedStarts", reply.body["failedStarts"]),
      calls: numbers("calls", reply.body["calls"]),
    };
  });

/** The start wait of the lane (`OUTBOUND_READY_WAIT_MS` in `vite.config.ts`). */
const LANE_READY_WAIT_MS = 90_000;
/** The longest wait for the end of a warm window. */
const STOP_WAIT_MS = 60_000;
/** The cold-start rounds of the warm-window test. */
const COLD_ROUNDS = 2;
/** Sequential calls served by one warm container per round. */
const WARM_CALLS_PER_ROUND = 2;
/**
 * The time limit of the warm-window test. Each round can wait for the end of
 * the warm window and for one full cold start, and the rounds run one after
 * the other. The default test limit of 240 seconds covers only four slow
 * rounds.
 */
const COLD_ROUNDS_TIMEOUT_MS =
  COLD_ROUNDS * (STOP_WAIT_MS + LANE_READY_WAIT_MS) + STOP_WAIT_MS + 60_000;

/** Waits until no outbound runner container of this lane runs. */
const noOutboundContainer = runningContainersOf(HOST).pipe(
  Effect.repeat({ until: (ids) => ids.size === 0, schedule: Schedule.spaced("500 millis") }),
  Effect.timeoutOrElse({
    duration: STOP_WAIT_MS,
    orElse: () => Effect.die("the warm window never ended"),
  }),
);

test(
  "each purpose sends one request through the host object and the container",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    yield* gate.setProof("lane-proof-value");
    const cases = [
      ["webhook_delivery", "https://webhook-delivery.relay.fixture.test/hook"],
      ["channel_check", "https://channel-check.relay.fixture.test/hook"],
      ["ownership_file", "https://ownership-file.relay.fixture.test/"],
      ["callback_check", "https://callback-check.relay.fixture.test/events"],
      ["mcp_event_delivery", "https://mcp-event.relay.fixture.test/events"],
    ] as const;
    for (const [purpose, url] of cases) {
      expect({ purpose, ...(yield* outbound(apiUrl, purpose, url)) }).toEqual({
        purpose,
        httpStatus: 200,
        status: 200,
        failure: null,
      });
    }
    const relayed = yield* gate.relayed;
    const to = (host: string) =>
      Arr.filter(relayed, (entry) => Str.startsWith(`${host}.relay.fixture.test/`)(entry.target));
    expect(to("webhook-delivery")[0]?.headers["x-isagentready-signature"]).toMatch(
      /^v1=[0-9a-f]+$/,
    );
    expect(to("channel-check")[0]?.body).toContain('"event":"verification"');
    expect(to("ownership-file")).toMatchObject([
      {
        method: "GET",
        target: "ownership-file.relay.fixture.test/.well-known/isagentready-verification.txt",
        headers: { "user-agent": "IsAgentReady/1.0 (+https://isagentready.com)" },
      },
    ]);
    expect(to("callback-check")[0]?.headers["webhook-signature"]).toMatch(/^v1,/);
    expect(to("mcp-event")[0]?.headers["x-mcp-subscription-id"]).toBe("lane-subscription");

    // The container still applies the address policy: a private address gets no request.
    expect(yield* outbound(apiUrl, "webhook_delivery", "https://10.0.0.1/hook")).toEqual({
      httpStatus: 200,
      status: null,
      failure: "transport",
    });
    expect((yield* request("GET", `${apiUrl}/internal/test/outbound/stats`)).status).toBe(404);
    expect(
      (yield* request("POST", `${apiUrl}/internal/test/outbound/shell`, yield* internalHeaders))
        .status,
    ).toBe(404);
  }),
);

test(
  "a burst of webhook deliveries leaves a scan its normal time",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    const scanTime = (domain: string) =>
      Effect.gen(function* () {
        const startedAt = yield* Clock.currentTimeMillis;
        expect((yield* postScan(apiUrl, `http://${domain}/`)).status).toBe(202);
        const result = yield* waitForResult(apiUrl, domain);
        expect(result.body["status"]).toBe("completed");
        return (yield* Clock.currentTimeMillis) - startedAt;
      });
    const alone = yield* scanTime("paced-901.fixture.test");

    const startsBefore = (yield* hostStats(apiUrl)).starts.length;
    const outboundCount = yield* Ref.make(0);
    const sampler = yield* Effect.forkChild(
      runningContainersOf(HOST).pipe(
        Effect.tap((ids) => Ref.update(outboundCount, (most) => Math.max(most, ids.size))),
        Effect.repeat(Schedule.spaced("300 millis")),
      ),
    );
    const scanStarts = yield* gate.asked("/");
    const scan = yield* Effect.forkChild(scanTime("paced-902.fixture.test"));
    yield* gate.asked("/").pipe(
      Effect.repeat({
        until: (count) => count > scanStarts,
        schedule: Schedule.spaced("50 millis"),
      }),
      Effect.timeout("30 seconds"),
      Effect.orDie,
    );
    const deliveries = yield* Effect.forEach(
      Arr.range(1, 30),
      (index) =>
        outbound(apiUrl, "webhook_delivery", `https://burst.relay.fixture.test/hook/${index}`),
      { concurrency: "unbounded" },
    );
    const memory = yield* containerMemory(HOST);
    const withBurst = yield* Fiber.join(scan);
    yield* Fiber.interrupt(sampler);
    const stats = yield* hostStats(apiUrl);

    yield* Console.log("Outbound burst", {
      scanAloneMs: alone,
      scanWithBurstMs: withBurst,
      burstStarts: stats.starts.length - startsBefore,
      outboundContainers: yield* Ref.get(outboundCount),
      memory: Arr.join(memory, ", "),
    });
    expect(Arr.map(deliveries, (reply) => reply.status)).toEqual(Arr.replicate(200, 30));
    // One instance serves the whole burst.
    expect(stats.starts.length - startsBefore).toBeLessThanOrEqual(1);
    expect(yield* Ref.get(outboundCount)).toBe(1);
    // The scan polls each second, so the margin covers the poll and the load of the machine.
    expect(withBurst).toBeLessThanOrEqual(Math.max(2 * alone, alone + 10_000));
  }),
);

test(
  "the alarm ends the warm window, and each cold start serves the next call",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const before = yield* hostStats(apiUrl);
    for (const round of Arr.range(1, COLD_ROUNDS)) {
      yield* noOutboundContainer;
      for (const call of Arr.range(1, WARM_CALLS_PER_ROUND)) {
        const reply = yield* outbound(
          apiUrl,
          "webhook_delivery",
          `https://timing-${round}.relay.fixture.test/hook/${call}`,
        );
        // A cold start that gives no ready runner fails here, not as a call without a status.
        expect({ round, call, failedStarts: (yield* hostStats(apiUrl)).failedStarts }).toEqual({
          round,
          call,
          failedStarts: before.failedStarts,
        });
        expect(reply.status).toBe(200);
      }
    }
    yield* noOutboundContainer;
    const stats = yield* hostStats(apiUrl);
    const coldStarts = stats.starts.slice(before.starts.length);
    const calls = stats.calls.slice(before.calls.length);
    yield* Console.log("Outbound timings (ms)", { starts: coldStarts, calls });
    expect(coldStarts).toHaveLength(COLD_ROUNDS);
    expect(calls).toHaveLength(COLD_ROUNDS * WARM_CALLS_PER_ROUND);
  }),
  { timeout: COLD_ROUNDS_TIMEOUT_MS },
);
