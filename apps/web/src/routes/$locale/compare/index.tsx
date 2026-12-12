import { normalizeCompareInput } from "@isagentready/api/scan-target";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { CompareLoadView } from "../../../pages/compare-page.tsx";
import { compareFormLoader, compareHead, compareLoadOf } from "../../../pages/compare-route.ts";

/**
 * Phoenix: `/:locale/compare` (`CompareLive`). The form sends `domain_a` and `domain_b` with
 * GET. Two valid domains go on to `/:locale/compare/:a/:b`; an invalid one shows the form with
 * the error of each field.
 */
type CompareSearch = {
  readonly domain_a?: string | undefined;
  readonly domain_b?: string | undefined;
};

const searchString = (value: unknown): string | undefined =>
  ["string", "number"].includes(typeof value) ? normalizeCompareInput(String(value)) : undefined;

const Page = (): ReactElement | null => (
  <CompareLoadView context={Route.useRouteContext()} loaded={Route.useLoaderData()} />
);

export const Route = createFileRoute("/$locale/compare/")({
  validateSearch: (raw: Record<string, unknown>): CompareSearch => ({
    domain_a: searchString(raw["domain_a"]),
    domain_b: searchString(raw["domain_b"]),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, context, deps }) =>
    compareFormLoader(context, params.locale, { a: deps.domain_a, b: deps.domain_b }),
  head: ({ match, loaderData }) => compareHead(match, compareLoadOf(loaderData)),
  component: Page,
});
