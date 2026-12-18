/** The shared parts of the page of one monitored site. */
import type { MonitoringView } from "@isagentready/monitoring-page/model";
import type { ReactElement, ReactNode } from "react";
import { cardClass, type PillTone, StatusPill } from "./parts.tsx";
import type { Locale } from "./paths.ts";

export type SiteView = Extract<MonitoringView, { readonly _tag: "Site" }>;
export type SiteTab = "overview" | "history" | "settings";

export type SiteProps = { readonly view: SiteView; readonly locale: Locale };

export const sitePath = (locale: Locale, siteId: string): string =>
  `/${locale}/monitoring/${siteId}`;

export const tabHref = (locale: Locale, siteId: string, tab: SiteTab): string =>
  tab === "overview" ? sitePath(locale, siteId) : `${sitePath(locale, siteId)}?tab=${tab}`;

/** The public result of the last usable check, or `null` without a result. */
export const resultPath = ({ view, locale }: SiteProps): string | null =>
  view.result === null
    ? null
    : `/${locale}/scan/${encodeURIComponent(view.site.domain)}/snapshots/${view.result.scanId}`;

/** One form post of the site page: a hidden action and its fields. */
export const ActionForm = ({
  id,
  locale,
  siteId,
  action,
  children,
  className,
  onSubmit,
}: {
  readonly id?: string | undefined;
  readonly locale: Locale;
  readonly siteId: string;
  readonly action: string;
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly onSubmit?: (() => void) | undefined;
}): ReactElement => (
  <form
    id={id}
    method="post"
    action={sitePath(locale, siteId)}
    className={className}
    onSubmit={onSubmit}
  >
    <input type="hidden" name="_action" value={action} />
    {children}
  </form>
);

/** The title of a side card. */
export const sideTitle = "font-body text-[15px] leading-5 font-bold tracking-normal text-balance";

/** The title of a settings card. */
export const cardTitle = "font-display text-xl leading-[26px] font-bold tracking-normal";

/** The muted text of a card. */
export const bodyText = "text-sm leading-[21px] text-muted";

/** The muted small text of a card. */
export const smallText = "text-[13px] leading-[19px] text-muted";

/** The small label above a value. */
export const valueLabel = "text-[13px] leading-4 font-semibold text-muted";

/** A card with a title, an optional status pill and a row of actions below a line. */
export const SettingsCard = ({
  id,
  headingId,
  title,
  pill,
  actions,
  children,
}: {
  readonly id?: string;
  readonly headingId: string;
  readonly title: string;
  readonly pill?: { readonly tone: PillTone; readonly text: string } | undefined;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}): ReactElement => (
  <section
    id={id}
    aria-labelledby={headingId}
    className={`flex min-w-0 scroll-mt-28 flex-col gap-3.5 p-5 sm:p-6 ${cardClass}`}
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id={headingId} className={cardTitle}>
        {title}
      </h2>
      {pill !== undefined && (
        <StatusPill tone={pill.tone} plain>
          {pill.text}
        </StatusPill>
      )}
    </div>
    {children}
    {actions !== undefined && (
      <div className="flex flex-wrap items-center gap-2.5 border-t border-border pt-4">
        {actions}
      </div>
    )}
  </section>
);
