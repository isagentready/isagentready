import { m } from "@isagentready/i18n";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import type { ReactElement } from "react";
import { MethodologyPage } from "../../../pages/methodology-page.tsx";
import { methodologyPage } from "../../../server/methodology.ts";
import { shellSite } from "../../../shell/context.ts";
import { pageHead } from "../../../shell/head.ts";
import { localeUrl } from "../../../shell/site.ts";

/** A port of `MethodologyLive`. The server reads the catalog of the current version. */
const loadMethodology = createServerFn({ method: "GET" })
  .validator((locale: unknown): string => (locale === "nl" ? "nl" : "en"))
  .handler(async ({ data }) => methodologyPage(data));

const Methodology = (): ReactElement | null => {
  const context = Route.useRouteContext();
  const data = Route.useLoaderData();
  if (data === null || data === undefined || !("version" in data)) {
    return null;
  }
  return <MethodologyPage context={context} data={data} />;
};

export const Route = createFileRoute("/$locale/methodology/")({
  loader: async ({ params }) => {
    const data = await loadMethodology({ data: params.locale });
    return data ?? notFound();
  },
  head: ({ match }) => {
    const site = shellSite(match.context.shell);
    return pageHead(match, {
      pageTitle: m.methodology_methodology_0d8d520a(),
      seo: {
        title: m.methodology_methodology_0d8d520a(),
        description: m.methodology_how_isagentready_checks_websites_for_ai_c4f701ca(),
        url: localeUrl(site, match.context.locale, "/methodology"),
      },
    });
  },
  component: Methodology,
});
