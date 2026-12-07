import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import type { ReactElement } from "react";
import {
  CheckpointHeader,
  DetailsSection,
  FixSection,
  RetiredNote,
  VerificationScope,
  VerifySection,
  WhySection,
} from "../../../../pages/checkpoint-page.tsx";
import { checkpointPage } from "../../../../server/methodology.ts";
import { shellSite } from "../../../../shell/context.ts";
import { notFoundHead, pageHead } from "../../../../shell/head.ts";
import { PageFooter } from "../../../../shell/page-layout.tsx";
import { localeUrl } from "../../../../shell/site.ts";
import {
  CheckpointFailRate,
  loadCheckpointAggregate,
} from "../../../../slots/checkpoint-aggregate.tsx";

/** A port of `CheckpointLive`. */
type CheckpointRequest = { readonly locale: string; readonly id: string };

const field = (input: unknown, key: string): unknown =>
  typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;

const checkpointRequest = (input: unknown): CheckpointRequest => {
  const id = field(input, "id");
  return {
    locale: field(input, "locale") === "nl" ? "nl" : "en",
    id: typeof id === "string" ? id : "",
  };
};

/** The loader data of a found checkpoint. A redirect or a 404 has no `kind`. */
const isFound = <A extends object>(
  loaded: A | undefined,
): loaded is Extract<A, { readonly kind: "found" }> =>
  loaded !== undefined && Reflect.get(loaded, "kind") === "found";

const loadCheckpoint = createServerFn({ method: "GET" })
  .validator(checkpointRequest)
  .handler(async ({ data }) => {
    const lookup = checkpointPage(data.locale, data.id);
    return lookup.kind === "found"
      ? { ...lookup, aggregate: await loadCheckpointAggregate(data.id) }
      : lookup;
  });

const Checkpoint = (): ReactElement | null => {
  const context = Route.useRouteContext();
  const loaded = Route.useLoaderData();
  if (!isFound(loaded)) {
    return null;
  }
  const { definition, practices } = loaded.data;
  const { locale } = context;
  return (
    <>
      <div className="content-product px-4 sm:px-6 py-16">
        <CheckpointHeader locale={locale} definition={definition} />
        <VerificationScope practices={practices} />
        <CheckpointFailRate locale={locale} aggregate={loaded.aggregate} />
        <RetiredNote
          locale={locale}
          retired={definition.lifecycle.retired}
          replacedBy={definition.lifecycle.replacedBy}
        />
        <WhySection why={definition.why} />
        <FixSection locale={locale} definition={definition} />
        <VerifySection verify={definition.verify} />
        <DetailsSection definition={definition} />
      </div>
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/methodology/checkpoints/$id")({
  loader: async ({ params }) => {
    const lookup = await loadCheckpoint({ data: { locale: params.locale, id: params.id } });
    switch (lookup.kind) {
      case "found":
        return lookup;
      case "redirect":
        return redirect({
          href: `/${params.locale}/methodology/checkpoints/${lookup.id}`,
          statusCode: 302,
        });
      case "missing":
        return notFound();
      default: {
        const exhaustive: never = lookup;
        return exhaustive;
      }
    }
  },
  head: ({ match, loaderData }) => {
    if (loaderData === undefined || !("kind" in loaderData) || loaderData.kind !== "found") {
      return notFoundHead(match);
    }
    const { definition } = loaderData.data;
    return pageHead(match, {
      pageTitle: definition.name,
      seo: {
        title: definition.name,
        description: definition.fix.summary,
        url: localeUrl(
          shellSite(match.context.shell),
          match.context.locale,
          `/methodology/checkpoints/${definition.id}`,
        ),
      },
    });
  },
  component: Checkpoint,
});
