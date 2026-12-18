/** The bar of a private page: the way back to the workspace and the sign-out. */
import type { ReactElement } from "react";
import { linkText, text } from "./copy.ts";
import { ActionButton } from "./parts.tsx";
import type { Locale } from "./paths.ts";

/** The sign-out of the monitoring session. */
export const SignOutForm = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <form id="monitoring-sign-out" method="post" action={`/${locale}/monitoring/logout`}>
    <ActionButton type="submit" tone="outline">
      {linkText.signOut(locale)}
    </ActionButton>
  </form>
);

export const SessionBar = ({
  locale,
  showBack = false,
  floating = false,
}: {
  readonly locale: Locale;
  readonly showBack?: boolean;
  /** The bar stands beside the page header on a wide screen and below the page on a small one. */
  readonly floating?: boolean;
}): ReactElement => (
  <div
    className={`content-product flex min-w-0 flex-wrap items-center gap-3 px-5 pt-4 font-body sm:px-6 ${showBack ? "justify-between" : "justify-end"} ${floating ? "-mt-16 pb-8 lg:absolute lg:inset-x-0 lg:top-0 lg:mt-0 lg:pb-0" : ""}`}
  >
    {showBack && (
      <nav aria-label={text("workspace_back", locale)} className="min-w-0">
        <a
          id="workspace-back-link"
          href={`/${locale}/monitoring`}
          className="inline-flex min-h-11 items-center gap-2 rounded-[8px] text-sm leading-[18px] font-semibold text-base-content hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <span className="ph-arrow-left-bold size-3.5" aria-hidden="true" />
          {text("workspace_back", locale)}
        </a>
      </nav>
    )}
    <SignOutForm locale={locale} />
  </div>
);
