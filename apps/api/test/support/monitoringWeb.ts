/**
 * The shared steps of the tests of the monitoring pages: the ports of the
 * Worker with faults that a test turns on, the form posts and the views, and a
 * site that goes through the setup of an owner. Each step runs on `flowLayer`.
 */
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { RateLimited } from "@isagentready/monitoring/Errors";
import { AccessRateLimiter } from "@isagentready/monitoring/Services";
import type {
  ActionAnswer,
  LinkAnswer,
  ProofInstructions,
  ViewAnswer,
} from "@isagentready/monitoring-page/model";
import type { ScanRow } from "@isagentready/db/Rows";
import { Scanning } from "@isagentready/db/Scanning";
import { completedScan } from "../../../../packages/monitoring/test/fixtures.ts";
import { type flowLayer, Harness } from "../../../../packages/monitoring/test/support.ts";
import { JobSendFailed, MonitoringJobs, type Send } from "../../src/monitoring/messages.ts";
import {
  type ActionInput,
  Background,
  BaselineScanFailed,
  BaselineScans,
  runAction,
} from "../../src/monitoringWeb/actions.ts";
import { consumeAccessLink } from "../../src/monitoringWeb/links.ts";
import { buildView } from "../../src/monitoringWeb/view.ts";

export const IP = "203.0.113.9";

/** The services of the test layer. */
type Flow = Layer.Success<typeof flowLayer>;

/** A port that does not work. */
type Fault = "queue" | "scan" | "rate_limit";

export const pagePorts = Effect.gen(function* () {
  const jobs = yield* Ref.make<ReadonlyArray<Send>>([]);
  const scans = yield* Ref.make<ReadonlyArray<{ readonly url: string; readonly fresh: boolean }>>(
    [],
  );
  const faults = yield* Ref.make<ReadonlySet<Fault>>(new Set());
  const failing = <E>(fault: Fault, error: E) =>
    Effect.flatMap(Ref.get(faults), (active) =>
      active.has(fault) ? Effect.fail(error) : Effect.void,
    );
  const layer = Layer.mergeAll(
    Layer.succeed(Background, { run: (work) => work }),
    Layer.succeed(MonitoringJobs, {
      send: (sends) =>
        Effect.andThen(
          failing("queue", new JobSendFailed()),
          Ref.update(jobs, (list) => [...list, ...sends]),
        ),
    }),
    Layer.succeed(BaselineScans, {
      start: ({ url, fresh }) =>
        Effect.andThen(
          failing("scan", new BaselineScanFailed()),
          Ref.update(scans, (list) => [...list, { url, fresh }]),
        ),
    }),
    Layer.succeed(AccessRateLimiter, {
      check: () => failing("rate_limit", new RateLimited({ retryAfterSeconds: 60 })),
    }),
  );
  return { jobs, scans, faults, layer };
});

export type Ports = Effect.Success<typeof pagePorts>;

export const act = (
  ports: Ports,
  input: Partial<ActionInput> & Pick<ActionInput, "action">,
): Effect.Effect<ActionAnswer, unknown, Flow> =>
  runAction({
    locale: "en",
    siteId: null,
    fields: {},
    sessionToken: "",
    ip: IP,
    ...input,
  }).pipe(Effect.provide(ports.layer));

export const view = (
  token: string,
  siteId: string | null = null,
  newSite = false,
): Effect.Effect<ViewAnswer, unknown, Flow> => buildView({ sessionToken: token, siteId, newSite });

/** The token of the last e-mail link. */
export const lastLinkToken = Effect.gen(function* () {
  const mail = yield* Ref.get((yield* Harness).mail);
  const text = mail.at(-1)?.text ?? "";
  return decodeURIComponent(/[?]token=([^\s&]+)/.exec(text)?.[1] ?? "");
});

export const opened = (answer: LinkAnswer): { readonly token: string; readonly redirect: string } =>
  answer._tag === "Opened" ? answer : { token: "", redirect: "" };

/** Requests a setup link and opens it: the setup session token. */
export const openSetup = (ports: Ports, domain: string): Effect.Effect<string, unknown, Flow> =>
  Effect.gen(function* () {
    const requested = yield* act(ports, {
      action: "request_setup",
      fields: { url: `https://${domain}`, email: "Owner@Example.com" },
    });
    expect(requested.form?.state).toBe("email_sent");
    const link = yield* consumeAccessLink({ token: yield* lastLinkToken, locale: "en" }).pipe(
      Effect.provide(ports.layer),
    );
    expect(link._tag).toBe("Opened");
    return opened(link).token;
  });

/** The proof instructions of a setup session, or `null` for another view. */
export const proofOf = (token: string): Effect.Effect<ProofInstructions | null, unknown, Flow> =>
  Effect.map(view(token), (answer) =>
    answer.view._tag === "Setup" ? answer.view.instructions : null,
  );

/** The file proof URL answers `body` one time. */
export const replyToProof = (
  instructions: ProofInstructions | null,
  body: string,
): Effect.Effect<void, never, Harness> =>
  Effect.gen(function* () {
    const harness = yield* Harness;
    yield* Ref.set(
      harness.replies,
      new Map([[instructions?.proofUrl ?? "", [{ status: 200, body }]]]),
    );
  });

/** The expected body of the file proof. */
export const challengeOf = (instructions: ProofInstructions | null): string =>
  instructions?.challenge ?? "";

/** The site session token and the site id of a confirmed proof. */
export const confirmedSite = (
  checked: ActionAnswer,
): { readonly token: string; readonly siteId: string } => ({
  token: checked.session._tag === "Set" ? checked.session.token : "",
  siteId: Str.split(checked.redirect ?? "", "/").at(-1) ?? "",
});

/** A setup through the file proof: the site session and the site id. */
export const provenSite = (
  ports: Ports,
  domain: string,
): Effect.Effect<
  { readonly token: string; readonly siteId: string; readonly checked: ActionAnswer },
  unknown,
  Flow
> =>
  Effect.gen(function* () {
    const setupToken = yield* openSetup(ports, domain);
    yield* act(ports, {
      action: "select_proof_method",
      sessionToken: setupToken,
      fields: { method: "file" },
    });
    const instructions = yield* proofOf(setupToken);
    yield* replyToProof(instructions, challengeOf(instructions));
    const checked = yield* act(ports, { action: "check_proof", sessionToken: setupToken });
    expect(checked.session._tag).toBe("Set");
    return { ...confirmedSite(checked), checked };
  });

/** A completed scan of the domain of a site, with the statuses of its checks. */
export const scanOf = (
  domain: string,
  checkpoints: Parameters<typeof completedScan>[1]["checkpoints"],
  at = 123_456,
): Effect.Effect<ScanRow, unknown, Flow> =>
  Effect.gen(function* () {
    const website = yield* (yield* Scanning).findOrCreateWebsite({
      domain,
      url: `https://${domain}`,
    });
    return yield* completedScan(website, { at, score: 80, checkpoints });
  });
