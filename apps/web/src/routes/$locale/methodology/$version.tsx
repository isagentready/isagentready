import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import type { ReactElement } from "react";
import { MethodologyPage, methodologyVersionHead } from "../../../pages/methodology-page.tsx";
import { methodologyPage } from "../../../server/methodology.ts";

type VersionRequest = { readonly locale: string; readonly version: string };

const field = (input: unknown, key: string): unknown =>
  typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;

const versionRequest = (input: unknown): VersionRequest => {
  const version = field(input, "version");
  return {
    locale: field(input, "locale") === "nl" ? "nl" : "en",
    version: typeof version === "string" ? version : "",
  };
};

const loadMethodologyVersion = createServerFn({ method: "GET" })
  .validator(versionRequest)
  .handler(async ({ data }) => methodologyPage(data.locale, data.version));

const MethodologyVersion = (): ReactElement | null => {
  const context = Route.useRouteContext();
  const data = Route.useLoaderData();
  if (data === null || data === undefined || !("version" in data)) {
    return null;
  }
  return <MethodologyPage context={context} data={data} />;
};

export const Route = createFileRoute("/$locale/methodology/$version")({
  loader: async ({ params }) => {
    const data = await loadMethodologyVersion({
      data: { locale: params.locale, version: params.version },
    });
    if (data === null) {
      return notFound();
    }
    if (data.version === data.currentVersion) {
      return redirect({
        href: `/${params.locale}/methodology`,
        statusCode: 302,
      });
    }
    return data;
  },
  head: ({ match, loaderData }) =>
    methodologyVersionHead(
      match,
      loaderData !== undefined && loaderData !== null && "version" in loaderData
        ? loaderData
        : undefined,
    ),
  component: MethodologyVersion,
});
