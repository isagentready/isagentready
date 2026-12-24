/**
 * The test layers of the monitoring flows: the data layer on a fresh SQLite
 * database with the D1 limits, the test secrets, an in-memory scan document
 * store, and recording or scripted fakes for every outside effect.
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { McpEvents } from "@isagentready/db/McpEvents";
import { Monitoring } from "@isagentready/db/Monitoring";
import { Outcomes } from "@isagentready/db/Outcomes";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import { MonitoringAccessFlows } from "@isagentready/db/MonitoringAccessFlows";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import {
  OutboundTransport,
  type TransportOptions,
  type TransportResponse,
} from "@isagentready/outbound-transport";
import { PrivateAddress, TransportError } from "@isagentready/outbound-transport/errors";
import { withDatabase } from "../../db/test/support/layers.ts";
import { utf8 } from "../src/Crypto.ts";
import { type DnsAnswer, DnsLookupFailed, DnsResolver } from "../src/DnsOwnership.ts";
import { InvalidInput, RateLimited } from "../src/Errors.ts";
import { testSecretsLayer } from "../src/Secrets.ts";
import {
  AccessRateLimiter,
  ConfirmationLimiter,
  MailFailed,
  Mailer,
  MonitoringConfig,
  type OutgoingEmail,
  ScanQuota,
  SecurityReporter,
  Throttle,
  WebsiteDirectory,
} from "../src/Services.ts";

/** One request that the fake transport saw. */
interface SentRequest {
  readonly url: string;
  readonly method: string;
  readonly options: TransportOptions | undefined;
}

/** A scripted answer of the fake transport. */
type Reply =
  | {
      readonly status: number;
      readonly body?: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly finalUrl?: string;
    }
  | { readonly fail: "timeout" | "private" }
  /** Answers 200 with the `challenge` of the request body. */
  | { readonly echo: true };

/** The state that a test reads and scripts. */
export class Harness extends Context.Service<
  Harness,
  {
    readonly mail: Ref.Ref<ReadonlyArray<OutgoingEmail>>;
    readonly mailFailures: Ref.Ref<number>;
    /** True: the mailer never answers. */
    readonly mailHangs: Ref.Ref<boolean>;
    readonly requests: Ref.Ref<ReadonlyArray<SentRequest>>;
    /** Answers by URL, used in order; the last answer repeats. */
    readonly replies: Ref.Ref<ReadonlyMap<string, ReadonlyArray<Reply>>>;
    readonly dns: Ref.Ref<ReadonlyMap<string, DnsAnswer | DnsLookupFailed>>;
    readonly conflicts: Ref.Ref<ReadonlyArray<string>>;
    readonly quota: Ref.Ref<{
      readonly allow: boolean;
      readonly reserved: number;
      readonly confirmed: number;
    }>;
  }
>()("test/Harness") {}

const harness = Layer.effect(
  Harness,
  Effect.gen(function* () {
    return {
      mail: yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]),
      mailFailures: yield* Ref.make(0),
      mailHangs: yield* Ref.make(false),
      requests: yield* Ref.make<ReadonlyArray<SentRequest>>([]),
      replies: yield* Ref.make<ReadonlyMap<string, ReadonlyArray<Reply>>>(new Map()),
      dns: yield* Ref.make<ReadonlyMap<string, DnsAnswer | DnsLookupFailed>>(new Map()),
      conflicts: yield* Ref.make<ReadonlyArray<string>>([]),
      quota: yield* Ref.make({ allow: true, reserved: 0, confirmed: 0 }),
    };
  }),
);

/** The next scripted reply of a URL; the last reply repeats. */
const nextReply = (
  replies: Ref.Ref<ReadonlyMap<string, ReadonlyArray<Reply>>>,
  url: string,
): Effect.Effect<Reply> =>
  Ref.modify(replies, (map) => {
    const [reply = { status: 404 }, ...rest] = map.get(url) ?? [];
    return [reply, new Map(map).set(url, Arr.isReadonlyArrayEmpty(rest) ? [reply] : rest)];
  });

const echoBody = (options: TransportOptions | undefined): string => {
  const body = typeof options?.body === "string" ? options.body : "";
  return `{"challenge":"${/"challenge":"([^"]+)"/.exec(body)?.[1] ?? ""}"}`;
};

/** The response or the failure of a scripted reply. */
const answer = (
  url: string,
  next: Effect.Effect<Reply>,
  options: TransportOptions | undefined,
): Effect.Effect<TransportResponse, PrivateAddress | TransportError> =>
  Effect.flatMap(next, (reply) => {
    if ("echo" in reply) {
      return Effect.succeed({
        status: 200,
        headers: { "content-type": "application/json" },
        body: utf8(echoBody(options)),
        finalUrl: url,
      });
    }
    if ("fail" in reply) {
      return Effect.fail(
        reply.fail === "private" ? new PrivateAddress() : new TransportError({ reason: "timeout" }),
      );
    }
    return Effect.succeed({
      status: reply.status,
      headers: reply.headers ?? { "content-type": "text/plain" },
      body: utf8(reply.body ?? ""),
      finalUrl: reply.finalUrl ?? url,
    });
  });

const fakes = Layer.effectContext(
  Effect.gen(function* () {
    const state = yield* Harness;
    const scanning = yield* Scanning;
    const transport = OutboundTransport.of({
      request: (url, method, options) =>
        Effect.gen(function* () {
          yield* Ref.update(state.requests, (list) => [...list, { url, method, options }]);
          return yield* answer(url, nextReply(state.replies, url), options);
        }),
      validateUrl: (url) =>
        Str.includes("private")(url) ? Effect.fail(new PrivateAddress()) : Effect.void,
      resolvePublicDestination: () => Effect.die("not used"),
      tcpReachable: () => Effect.succeed(true),
    });
    return Context.make(OutboundTransport, transport).pipe(
      Context.add(
        Mailer,
        Mailer.of({
          send: (email) =>
            Effect.gen(function* () {
              if (yield* Ref.get(state.mailHangs)) {
                return yield* Effect.never;
              }
              const failures = yield* Ref.get(state.mailFailures);
              if (failures > 0) {
                yield* Ref.set(state.mailFailures, failures - 1);
                return yield* new MailFailed({ reason: "unavailable" });
              }
              yield* Ref.update(state.mail, (list) => [...list, email]);
            }),
        }),
      ),
      Context.add(
        DnsResolver,
        DnsResolver.of({
          lookupTxt: (name) =>
            Effect.flatMap(Ref.get(state.dns), (answers) => {
              const answer = answers.get(name) ?? { rcode: "nxdomain", records: [] };
              return Schema.is(DnsLookupFailed)(answer)
                ? Effect.fail(answer)
                : Effect.succeed(answer);
            }),
        }),
      ),
      Context.add(
        ScanQuota,
        ScanQuota.of({
          reserve: (siteId) =>
            Effect.gen(function* () {
              const quota = yield* Ref.get(state.quota);
              if (!quota.allow) {
                return yield* new RateLimited({ retryAfterSeconds: 120 });
              }
              yield* Ref.update(state.quota, (current) => ({
                ...current,
                reserved: current.reserved + 1,
              }));
              return { id: siteId };
            }),
          confirm: () =>
            Ref.update(state.quota, (current) => ({
              ...current,
              confirmed: current.confirmed + 1,
            })),
          release: () =>
            Ref.update(state.quota, (current) => ({
              ...current,
              reserved: current.reserved - 1,
            })),
        }),
      ),
      Context.add(
        SecurityReporter,
        SecurityReporter.of({
          membershipConflict: ({ accountId, siteId }) =>
            Ref.update(state.conflicts, (list) => [...list, `${accountId}:${siteId}`]),
        }),
      ),
      Context.add(
        WebsiteDirectory,
        WebsiteDirectory.of({
          findOrCreate: (url) => {
            if (!URL.canParse(url) || !Str.startsWith("https://")(url)) {
              return Effect.fail(new InvalidInput({ field: "url", code: "invalid_url" }));
            }
            const domain = new URL(url).hostname;
            return Effect.mapError(
              scanning.findOrCreateWebsite({ url: `https://${domain}`, domain }),
              () => new InvalidInput({ field: "url", code: "invalid_url" }),
            );
          },
        }),
      ),
    );
  }),
);

const data = withDatabase(
  Layer.mergeAll(
    MonitoringAccessFlows.layer.pipe(Layer.provideMerge(MonitoringAccess.layer)),
    Monitoring.layer,
    Outcomes.layer,
    Scanning.layer,
    McpEvents.layer,
  ),
);

/** Every service of the monitoring flows on one fresh database. */
export const flowLayer = fakes.pipe(
  Layer.provideMerge(Layer.mergeAll(harness, data)),
  Layer.provideMerge(
    Layer.mergeAll(
      testSecretsLayer,
      MonitoringConfig.test,
      Throttle.memory,
      AccessRateLimiter.unlimited,
      ConfirmationLimiter.unlimited,
      ScanDocumentStore.memory,
    ),
  ),
);
