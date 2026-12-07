import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Layer from "effect/Layer";
import { replayDocuments } from "./apps/api/src/ReplayDocuments.ts";
import Api from "./apps/api/src/worker.ts";
import AuditRunnerLive from "./apps/scan-runner/src/auditRuntime.ts";
import OutboundRunnerLive from "./apps/scan-runner/src/outboundRuntime.ts";
import ScanRunnerLive from "./apps/scan-runner/src/runtime.ts";
import ToolRunnerLive from "./apps/scan-runner/src/toolRuntime.ts";
import { Website, websiteProps } from "./apps/web/src/Website.ts";
import { guardStage } from "./tools/deploy/src/stages.ts";

/** The R2 objects of the replay lane (`apps/api/src/ReplayDocuments.ts`). */
const replayDirectory = process.env.REPLAY_R2_DIR;

/**
 * A finished production build of the web app. The stack lane sets it, so its browser tests load
 * the bundles of a deploy and not the modules of the Vite dev server.
 */
const webBuildDirectory = process.env.WEB_BUILD_DIR;

/**
 * The web Worker from a finished production build: `dist` is the output folder of
 * `apps/web/scripts/build-check.ts`. It has the name, the bindings and the observability settings (`websiteProps`) of `Website`.
 */
const builtWebsite = (dist: string) =>
  Cloudflare.Worker(
    "Website",
    Effect.map(websiteProps, ({ assets, ...props }) => ({
      // Written by `test/stack/support/webBuild.ts`: it exports only the handler of `server.js`.
      main: `${dist}/server/lane-entry.js`,
      assets: { ...assets, directory: `${dist}/client` },
      ...props,
    })),
  );

/** An Issues automation notifies after this many occurrences of an issue. */
const ISSUE_OCCURRENCES = 1;

/**
 * Sends an e-mail for each new issue of the Workers of this stage to
 * `OBSERVABILITY_ALERT_EMAIL` (docs/operations/observability.md). Each
 * automation covers one Worker, so two stages on one account do not send the
 * same issue twice. Without the address, for example in local development
 * and in the stack lane, the stack creates no alert.
 */
const issueAlerts = (
  workers: ReadonlyArray<{ readonly id: string; readonly workerName: Alchemy.Input<string> }>,
) =>
  Effect.gen(function* () {
    const email = yield* Config.option(Config.String("OBSERVABILITY_ALERT_EMAIL")).pipe(
      Effect.map(Option.filter((address) => Str.trim(address) !== "")),
      Effect.orDie,
    );
    if (Option.isNone(email)) {
      return;
    }
    const policy = yield* Cloudflare.Alerting.NotificationPolicy("IssuePolicy", {
      alertType: "workers_observability_real_time_issue",
      mechanisms: { email: [{ id: email.value }] },
    });
    for (const worker of workers) {
      yield* Cloudflare.Workers.IssueAutomation(`${worker.id}IssueAlerts`, {
        policyId: policy.policyId,
        service: worker.workerName,
        afterOccurrences: ISSUE_OCCURRENCES,
      });
    }
  });

/**
 * Local state is the default, so a contributor needs no Cloudflare account.
 * Set `ALCHEMY_STATE=cloudflare` to keep the state on the account.
 */
const state =
  process.env.ALCHEMY_STATE === "cloudflare" ? Cloudflare.state() : Alchemy.localState();

export default Alchemy.Stack(
  "isagentready",
  {
    providers: Cloudflare.providers(),
    state,
  },
  Effect.gen(function* () {
    // The deploy tool checks the stage too. This check also covers `alchemy deploy` and
    // `alchemy dev` without the tool.
    yield* guardStage(
      yield* Alchemy.Stage,
      yield* Config.option(Config.String("ISAGENTREADY_ENV")).pipe(
        Effect.map(Option.getOrUndefined),
        Effect.orDie,
      ),
    ).pipe(Effect.orDie);
    const api = yield* Api;
    const website = yield* webBuildDirectory === undefined
      ? Website
      : builtWebsite(webBuildDirectory);
    if (replayDirectory !== undefined) {
      yield* replayDocuments(replayDirectory);
    }
    yield* issueAlerts([
      { id: "Api", workerName: api.workerName },
      { id: "Website", workerName: website.workerName },
    ]);
    return {
      apiUrl: api.url.as<string>(),
      websiteUrl: website.url.as<string>(),
    };
  }).pipe(
    Effect.provide(
      Layer.mergeAll(ScanRunnerLive, ToolRunnerLive, AuditRunnerLive, OutboundRunnerLive),
    ),
  ),
);
