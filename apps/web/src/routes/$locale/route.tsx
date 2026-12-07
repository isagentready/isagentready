import { isLocale, type Locale } from "@isagentready/i18n";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { NotFoundPage } from "../../shell/error-pages.tsx";
import { PageLayout } from "../../shell/page-layout.tsx";

const LocaleNotFound = (): ReactElement => {
  const { locale, shell } = Route.useRouteContext();
  return <NotFoundPage locale={locale} shell={shell} />;
};

/**
 * The layout of every page under `/:locale`. A first segment that is not a locale does not match
 * this route. The Worker redirects such a path first, with the rules of `SetLocale` and
 * `LocaleRedirectController` (`shell/redirects.ts`). Each other path ends in the 404 page.
 */
export const Route = createFileRoute("/$locale")({
  params: {
    parse: (raw): { readonly locale: Locale } | false =>
      isLocale(raw.locale) ? { locale: raw.locale } : false,
    stringify: (params) => ({ locale: params.locale }),
  },
  beforeLoad: ({ params }) => ({ locale: params.locale }),
  component: PageLayout,
  notFoundComponent: LocaleNotFound,
});
