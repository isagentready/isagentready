/**
 * The route parts that the three compare routes share: the head and the
 * loaders. Port of the SEO of `CompareLive`. The components live in
 * `compare-page.tsx`, so the router can load them in the chunk of the route.
 */
import { boundScanInput, scanTarget, URL_TOO_LONG } from "@isagentready/api/scan-target";
import { downcase } from "@isagentready/scanner/elixir";
import { compareScoreSummary } from "./compare-summary.ts";
import { m } from "@isagentready/i18n";
import type { CompareResult } from "@isagentready/rankings-page/compare-model";
import { redirect } from "@tanstack/react-router";
import { type CompareLoad, loadCompare } from "../server/compare-page.ts";
import { type PageContext, shellSite } from "../shell/context.ts";
import { breadcrumbList, type Head, pageHead } from "../shell/head.ts";
import { localeUrl, siteBaseUrl, sites } from "../shell/site.ts";

type HeadMatch = { readonly context: PageContext; readonly pathname: string };

/** webmcpaudit.com has no compare page: Phoenix redirects to the page of isagentready.com. */
export const webMcpRedirect = (
  context: PageContext,
  locale: string,
): ReturnType<typeof redirect> | null =>
  shellSite(context.shell).key === "webmcpaudit"
    ? redirect({ href: `${siteBaseUrl(sites.isagentready)}/${locale}/compare`, statusCode: 302 })
    : null;

export const loadPair = (locale: string, a: string, b: string): Promise<CompareLoad> =>
  loadCompare({ data: { locale: locale === "nl" ? "nl" : "en", a, b } });

/**
 * The form of `/:locale/compare`. Two valid domains go on to `/:locale/compare/:a/:b`; an
 * invalid one gives the form with the error of each field.
 */
export const compareFormLoader = async (
  context: PageContext,
  locale: string,
  search: { readonly a: string | undefined; readonly b: string | undefined },
): Promise<CompareLoad | ReturnType<typeof redirect>> => {
  const moved = webMcpRedirect(context, locale);
  if (moved !== null) {
    return moved;
  }
  if (search.a === undefined && search.b === undefined) {
    return {
      kind: "view",
      view: { state: "select", domainA: "", domainB: "", errorA: null, errorB: null },
    };
  }
  const load = await loadPair(locale, search.a ?? "", search.b ?? "");
  if (load.kind === "view" && load.view.state !== "select") {
    const { a, b } = load.view;
    return redirect({
      href: `/${locale}/compare/${encodeURIComponent(a.domain)}/${encodeURIComponent(b.domain)}`,
      statusCode: 302,
    });
  }
  return load;
};

const isLoad = (value: unknown): value is CompareLoad =>
  typeof value === "object" && value !== null && "kind" in value;

export const compareLoadOf = (value: unknown): CompareLoad | undefined =>
  isLoad(value) ? value : undefined;

const defaultHead = (match: HeadMatch, robots?: string): Head => {
  const site = shellSite(match.context.shell);
  return pageHead(match, {
    pageTitle: m.web_compare_ai_readiness_cf27e42c(),
    seo: {
      title: m.web_compare_ai_readiness_cf27e42c(),
      description: m.web_compare_scores_categories_and_profiles_for_15489753(),
      url: localeUrl(site, match.context.locale, "/compare"),
      robots,
    },
  });
};

const resultHead = (match: HeadMatch, view: CompareResult): Head => {
  const site = shellSite(match.context.shell);
  const { locale } = match.context;
  const a = view.a.domain;
  const b = view.b.domain;
  const url = localeUrl(site, locale, `/compare/${a}/${b}`);
  return pageHead(match, {
    pageTitle: m.default_domain_a_vs_domain_b_40bd62d1({ domain_a: a, domain_b: b }),
    seo: {
      title: m.default_domain_a_vs_domain_b_ai_84024f9d({ domain_a: a, domain_b: b }),
      description: view.comparable
        ? view.a.outcome === "scored" && view.b.outcome === "scored"
          ? compareScoreSummary(view)
          : m.default_domain_a_measured_score_a_100_fb36d30f({
              domain_a: a,
              score_a: String(view.a.score ?? ""),
              domain_b: b,
              score_b: String(view.b.score ?? ""),
              methodology: view.methodologyVersion ?? "",
            })
        : m.web_a_comparison_requires_two_scores_from_be211238(),
      url,
      jsonLd: [
        breadcrumbList([
          [m.default_home_5f47dfe0(), localeUrl(site, locale, "/")],
          [m.default_compare_d78c5032(), localeUrl(site, locale, "/compare")],
          [`${a} vs ${b}`, url],
        ]),
      ],
    },
  });
};

/**
 * The head of a view. A form with errors and the status of running scans are not indexed: they
 * have no content of their own.
 */
export const compareHead = (match: HeadMatch, load: CompareLoad | undefined): Head => {
  if (load?.kind !== "view") {
    return defaultHead(match, "noindex, follow");
  }
  const { view } = load;
  switch (view.state) {
    case "compare":
      return resultHead(match, view);
    case "select":
      return defaultHead(
        match,
        view.domainA !== "" || view.domainB !== "" || view.errorA !== null || view.errorB !== null
          ? "noindex, follow"
          : undefined,
      );
    case "pending":
      return defaultHead(match, "noindex, follow");
    default: {
      const exhaustive: never = view;
      return exhaustive;
    }
  }
};

const fallbackOf = (value: string): string =>
  downcase(Array.from(value).slice(0, 253).join(""))
    .replace(/^https?:\/\//u, "")
    .replace(/^www\./u, "")
    .replace(/\/.*$/su, "");

const preservesRefusal = (candidate: string, message: string): boolean => {
  const result = scanTarget(candidate);
  return !result.ok && result.message === message;
};

/**
 * The prefill of `/compare/:a`: the domain that the compare scans (`scanTarget`), without
 * each leading `www.` label. An input that `scanTarget` refuses stays refused with the same
 * error after `<input type="text">` strips CR and LF, so that the compare reports it on submit.
 */
export const normalizeCompareDomain = (input: string): string => {
  const target = scanTarget(input);
  if (target.ok) {
    return target.domain;
  }
  if (target.message === URL_TOO_LONG) {
    // A browser strips CR and LF from `<input type="text">` before it sends the form.
    // Replace each line break with a space (same UTF-8 byte length) so the form sent again
    // gets the same length error.
    return boundScanInput(input.replaceAll(/[\r\n]/g, " "));
  }
  const stripped = boundScanInput(input.replaceAll(/[\r\n]/g, ""));
  const spaced = boundScanInput(input.replaceAll(/[\r\n]/g, " "));
  const candidates = [
    fallbackOf(stripped),
    stripped,
    fallbackOf(spaced),
    spaced,
    fallbackOf(spaced).replaceAll("@", " "),
    spaced.replaceAll("@", " "),
  ];
  return candidates.find((candidate) => preservesRefusal(candidate, target.message)) ?? stripped;
};
