import { Leads } from "@isagentready/db/Leads";
import type { PreparedMail } from "@isagentready/leads/Jobs";
import { MailFailed } from "@isagentready/mail/Mailer";
import * as Workflows from "alchemy/Workflows";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { resendMailerLayer } from "./monitoring/mailer.ts";
import { testHttpBase, testHttpClientLayer } from "./monitoring/testHttp.ts";
import { DownloadSecrets } from "./rendering/services.ts";
import { downloadSecretsConfig } from "./rendering/downloadSecrets.ts";
import { leadLinksConfig, resendApiKeyConfig } from "./reportMail/config.ts";
import { leadMailContentLayer } from "./reportMail/content.ts";
import { LeadMailWorkflow, runLeadMail } from "./reportMail/workflow.ts";
import { bindScanStorage, databaseLayer, pipelineServicesLayer } from "./ScanServices.ts";

const publicOrigin = Config.String("PUBLIC_BASE_URL").pipe(
  Config.withDefault("https://isagentready.com"),
  Effect.map((value) => {
    const url = URL.parse(value);
    return url?.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === ""
      ? Option.some(url.origin)
      : Option.none<string>();
  }),
);

export const leadMailWorkflowLive = Workflows.layer(
  LeadMailWorkflow,
  Effect.gen(function* () {
    const storage = yield* bindScanStorage;
    const links = yield* Effect.option(leadLinksConfig);
    const origin = yield* publicOrigin;
    const secrets = yield* downloadSecretsConfig;
    const providerKey = yield* resendApiKeyConfig;
    const testHttp = yield* testHttpBase;
    const database = Layer.mergeAll(
      pipelineServicesLayer(storage),
      Leads.layer.pipe(Layer.provide(databaseLayer(storage))),
      Layer.succeed(DownloadSecrets, secrets),
    );
    const httpClient = Option.match(testHttp, {
      onNone: () => FetchHttpClient.layer,
      onSome: (base) => testHttpClientLayer(base).pipe(Layer.provide(FetchHttpClient.layer)),
    });
    return (event: PreparedMail["message"]) => {
      if (Option.isNone(links) || Option.isNone(origin)) {
        return Effect.fail(new MailFailed({ reason: "unavailable" }));
      }
      const services = Layer.mergeAll(
        links.value,
        leadMailContentLayer(origin.value),
        resendMailerLayer(providerKey).pipe(Layer.provide(httpClient)),
      ).pipe(Layer.provideMerge(database));
      return runLeadMail(event).pipe(Effect.provide(services));
    };
  }),
);
