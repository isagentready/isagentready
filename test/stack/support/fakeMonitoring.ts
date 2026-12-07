/**
 * The fake providers of monitoring for the stack lane: the Resend e-mail
 * API and the two DNS over HTTPS resolvers. In a test stage the Worker
 * sends each monitoring HTTP request to `MONITORING_TEST_HTTP_BASE` as
 * `/<host><path>` (`apps/api/src/monitoring/testHttp.ts`), so no test sends
 * a real e-mail or asks a real resolver. Both resolvers receive the same query.
 */
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type * as Scope from "effect/Scope";
import { serveFixture } from "./fixtureHttp.ts";

/** One e-mail that reached the fake Resend API. */
interface CapturedEmail {
  readonly to: ReadonlyArray<string>;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly idempotencyKey: string | undefined;
}

export interface FakeMonitoring {
  readonly emails: ReadonlyArray<CapturedEmail>;
  /** The TXT values of each record name. A missing name answers NXDOMAIN. */
  readonly txt: Map<string, ReadonlyArray<string>>;
  /** The DNS names that the resolvers were asked for. */
  readonly questions: ReadonlyArray<string>;
  /** Makes the next `count` Resend POST requests answer `503` without recording a delivery. */
  readonly failNextEmails: (count: number) => void;
  /** Number of Resend POST requests rejected with `503`. */
  readonly failedEmailCount: () => number;
}

interface RawRequest {
  readonly method: string;
  readonly path: string;
  readonly idempotencyKey: string | undefined;
  readonly body: string;
}

interface Reply {
  readonly status: number;
  readonly body: string;
}

const Json = Schema.fromJsonString(Schema.Unknown);

/** JSON text of a value. */
const toJson = (value: unknown): string =>
  Effect.runSync(Schema.encodeEffect(Json)(value).pipe(Effect.orDie));

/** The value of JSON text, or `undefined`. */
const fromJson = (text: string): unknown =>
  Effect.runSync(
    Schema.decodeEffect(Json)(text).pipe(Effect.orElseSucceed((): unknown => undefined)),
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const stringList = (value: unknown): ReadonlyArray<string> =>
  Arr.isArray(value) ? Arr.filter(value, (item): item is string => typeof item === "string") : [];

/** The answer of a DNS JSON query: Cloudflare quotes TXT data, Google does not. */
const dnsAnswer = (state: FakeMonitoring, url: URL, quoted: boolean): string => {
  const name = url.searchParams.get("name") ?? "";
  const values = state.txt.get(name);
  if (values === undefined) {
    return toJson({ Status: 3, Question: [{ name, type: 16 }] });
  }
  return toJson({
    Status: 0,
    Question: [{ name, type: 16 }],
    Answer: Arr.map(values, (value) => ({
      name: `${name}.`,
      type: 16,
      TTL: 60,
      data: quoted ? `"${value}"` : value,
    })),
  });
};

interface FakeState extends FakeMonitoring {
  emails: Array<CapturedEmail>;
  questions: Array<string>;
  failuresRemaining: number;
  failedAttempts: number;
}

const stringRecord = (value: unknown): Readonly<Record<string, string>> => {
  if (!isRecord(value)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of Record.toEntries(value)) {
    if (typeof entry === "string") {
      result[key] = entry;
    }
  }
  return result;
};

const handleEmailPost = (state: FakeState, request: RawRequest): Reply => {
  if (state.failuresRemaining > 0) {
    state.failuresRemaining -= 1;
    state.failedAttempts += 1;
    return { status: 503, body: toJson({ error: "temporarily_unavailable" }) };
  }
  const body: unknown = fromJson(request.body);
  if (isRecord(body)) {
    state.emails.push({
      to: stringList(body["to"]),
      subject: typeof body["subject"] === "string" ? body["subject"] : "",
      text: typeof body["text"] === "string" ? body["text"] : "",
      html: typeof body["html"] === "string" ? body["html"] : "",
      headers: stringRecord(body["headers"]),
      idempotencyKey: request.idempotencyKey,
    });
  }
  return { status: 200, body: toJson({ id: `email_${state.emails.length}` }) };
};

const respond = (state: FakeState, request: RawRequest): Reply => {
  const url = new URL(request.path, "http://fake.test");
  if (url.pathname === "/api.resend.com/emails" && request.method === "POST") {
    return handleEmailPost(state, request);
  }
  if (url.pathname === "/cloudflare-dns.com/dns-query" || url.pathname === "/dns.google/resolve") {
    state.questions.push(url.searchParams.get("name") ?? "");
    return {
      status: 200,
      body: dnsAnswer(state, url, Str.startsWith("/cloudflare")(url.pathname)),
    };
  }
  return { status: 404, body: "{}" };
};

/** Starts the fake providers on `STACK_MONITORING_PORT` for the scope. */
export const startFakeMonitoring: Effect.Effect<FakeMonitoring, never, Scope.Scope> = Effect.gen(
  function* () {
    const port = yield* Effect.orDie(Config.Int("STACK_MONITORING_PORT"));
    const state: FakeState = {
      emails: new Array<CapturedEmail>(),
      txt: new Map<string, ReadonlyArray<string>>(),
      questions: new Array<string>(),
      failuresRemaining: 0,
      failedAttempts: 0,
      failNextEmails: (count) => {
        state.failuresRemaining = count;
      },
      failedEmailCount: () => state.failedAttempts,
    };
    yield* serveFixture(port, (request) => respond(state, request));
    return state;
  },
);
