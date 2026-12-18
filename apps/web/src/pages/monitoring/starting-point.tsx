/** The choice of a starting point. Port of `MonitoringComponents.Setup.starting_point_setup/1`. */
import { m } from "@isagentready/i18n";
import type { CheckOption, StartingPoint } from "@isagentready/monitoring-page/model";
import { ShortTime } from "@isagentready/ui/monitoring/local-time";
import { type ReactElement, type ReactNode, useState } from "react";
import { monitoringCopy, say, text } from "./copy.ts";
import { displayValue } from "./display.ts";
import { LevelPill } from "./overview.tsx";
import {
  ActionButton,
  cardClass,
  fieldSurface,
  inlineLinkClass,
  monoLine,
  sectionTitle,
  StatusPill,
} from "./parts.tsx";
import { SetupFrame } from "./setup-steps.tsx";
import { ActionForm, bodyText, type SiteProps, smallText } from "./site-parts.tsx";

const copy = monitoringCopy.starting_point_copy;

/** One state of the first scan: a title, a text and its action. */
const ScanCard = ({
  title,
  body,
  busy = false,
  children,
}: {
  readonly title: string;
  readonly body: string;
  /** The scan waits or runs. */
  readonly busy?: boolean;
  readonly children?: ReactNode;
}): ReactElement => (
  <div className={`flex w-full max-w-[560px] min-w-0 flex-col gap-3.5 p-5 sm:p-6 ${cardClass}`}>
    <h2 className={`${sectionTitle} flex items-center gap-2.5 text-[21px]! leading-[26px]!`}>
      {busy && (
        <span
          className="loading loading-spinner loading-sm shrink-0 text-primary"
          aria-hidden="true"
        />
      )}
      {title}
    </h2>
    <p className="text-sm leading-[22px] text-muted">{body}</p>
    {children !== undefined && (
      <div className="flex flex-wrap items-center gap-2.5 border-t border-border pt-4">
        {children}
      </div>
    )}
  </div>
);

const ScanForm = ({
  action,
  children,
  ...props
}: SiteProps & {
  readonly action: "start_baseline_scan" | "start_fresh_baseline_scan";
  readonly children: string;
}): ReactElement => (
  <ActionForm
    locale={props.locale}
    siteId={props.view.site.id}
    action={action}
    className="min-w-0 max-w-full"
  >
    <ActionButton type="submit" className="max-w-full px-5! py-3 wrap-anywhere">
      {children}
    </ActionButton>
  </ActionForm>
);

/** The state of the scan that the visitor started here. A completed scan shows as a choice. */
const ScanStatus = (props: SiteProps): ReactElement | null => {
  const { view, locale } = props;
  switch (view.baselineScan?.state) {
    case "pending":
    case "running":
      return (
        <div role="status" aria-live="polite">
          <ScanCard
            busy
            title={say(
              view.baselineScan.state === "pending" ? copy.scan_queued : copy.scan_running,
              locale,
            )}
            body={say(copy.private_return, locale)}
          />
        </div>
      );
    case "failed":
      return (
        <div role="status" aria-live="polite">
          <ScanCard
            title={say(copy.scan_failed_heading, locale)}
            body={text("scan_failed", locale)}
          >
            <ScanForm {...props} action="start_baseline_scan">
              {say(copy.try_scan_again, locale)}
            </ScanForm>
          </ScanCard>
        </div>
      );
    default:
      return null;
  }
};

const FirstScan = (props: SiteProps): ReactElement => (
  <ScanCard
    title={say(copy.no_scan_heading, props.locale)}
    body={say(copy.no_scan_body, props.locale)}
  >
    <ScanForm {...props} action="start_baseline_scan">
      {`${m.default_scan_8400fc32({}, { locale: props.locale })} ${displayValue(props.view.site.domain)}`}
    </ScanForm>
  </ScanCard>
);

const isBusy = ({ view }: SiteProps): boolean =>
  view.baselineScan?.state === "pending" || view.baselineScan?.state === "running";

const isDefault = (check: CheckOption): boolean => check.eligible && check.selected;

const ScanDate = ({
  point,
  locale,
}: {
  readonly point: StartingPoint;
  readonly locale: SiteProps["locale"];
}): ReactElement =>
  point.completedAt === null ? (
    <span className="wrap-anywhere">{point.scanId}</span>
  ) : (
    <ShortTime
      id={`starting-point-${point.scanId}`}
      date={new Date(point.completedAt)}
      locale={locale}
    />
  );

type ScanTileProps = SiteProps & {
  readonly point: StartingPoint;
  readonly selected: boolean;
  readonly onSelect: () => void;
};

/** The button of a scan: select it, or replace a selected old scan with a fresh one. */
const ScanTileAction = ({
  point,
  selected,
  onSelect,
  ...props
}: ScanTileProps): ReactElement | null => {
  const { view, locale } = props;
  if (selected) {
    return point.stale && !isBusy(props) ? (
      <ScanForm {...props} action="start_baseline_scan">
        {say(copy.fresh_scan_action, locale)}
      </ScanForm>
    ) : null;
  }
  return (
    <ActionForm locale={locale} siteId={view.site.id} action="choose_baseline">
      <input type="hidden" name="scan" value={point.scanId} />
      {point.checks.filter(isDefault).map((check) => (
        <input key={check.id} type="hidden" name="selected_checks" value={check.id} />
      ))}
      <ActionButton
        type="submit"
        tone="outline"
        onClick={(event) => {
          event.preventDefault();
          onSelect();
        }}
      >
        {say(point.stale ? copy.use_old_scan : copy.use_other_scan, locale)}
      </ActionButton>
    </ActionForm>
  );
};

/**
 * One completed scan. The selected scan shows its checks below. The button of another scan posts
 * its default checks, and with JavaScript it selects the scan on the page.
 */
const ScanTile = ({ point, selected, onSelect, ...props }: ScanTileProps): ReactElement => {
  const { view, locale } = props;
  return (
    <article
      className={`flex min-w-0 flex-col gap-2.5 rounded-[16px] p-5 ${fieldSurface} ${selected ? "border-2 border-primary" : "border border-[var(--field-border)]"}`}
    >
      <div className="flex min-h-5 flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[10px] leading-3 font-semibold text-muted">
          {selected
            ? m.web_scan_result_selected_67b57f0a({}, { locale })
            : say(copy.scan_result_label, locale)}
        </p>
        {point.stale && (
          <StatusPill tone="mid" plain>
            {m.web_older_than_30_days_08c96c74({}, { locale })}
          </StatusPill>
        )}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="font-body text-[17px] leading-[22px] font-bold tracking-normal">
          <ScanDate point={point} locale={locale} />
        </h2>
        {point.score !== null && (
          <p className={`${monoLine} text-muted`}>
            {m.web_score_100_context_only_96be31ad({ score: String(point.score) }, { locale })}
          </p>
        )}
      </div>
      <p className={smallText}>
        {point.stale
          ? `${say(copy.old_scan_heading, locale)} ${say(copy.old_scan_body, locale)}`
          : m.web_choose_the_results_to_monitor_1e2f87f8({}, { locale })}
      </p>
      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2">
        <ScanTileAction point={point} selected={selected} onSelect={onSelect} {...props} />
        <a
          href={`/${locale}/scan/${encodeURIComponent(view.site.domain)}`}
          className={`${inlineLinkClass} inline-flex items-center text-sm leading-5 pointer-coarse:min-h-11`}
        >
          {say(copy.open_scan_result, locale)}
        </a>
      </div>
    </article>
  );
};

const checkNote = (check: CheckOption, locale: SiteProps["locale"]): string => {
  if (!check.eligible) {
    return say(copy.failed_ineligible, locale);
  }
  return say(check.minimumStatus === "partial" ? copy.match_partial : copy.match_pass, locale);
};

const CheckRow = ({
  check,
  inputId,
  onToggle,
  locale,
}: {
  readonly check: CheckOption;
  readonly inputId: string;
  readonly onToggle: (checked: boolean) => void;
  readonly locale: SiteProps["locale"];
}): ReactElement => (
  <li className="flex min-w-0 items-start gap-3.5 border-t border-border py-3.5">
    <input
      id={inputId}
      type="checkbox"
      name="selected_checks"
      value={check.id}
      defaultChecked={isDefault(check)}
      disabled={!check.eligible}
      onChange={(event) => onToggle(event.currentTarget.checked)}
      className="checkbox checkbox-primary mt-px size-5! shrink-0 rounded-[6px]!"
      aria-describedby={`${inputId}-detail`}
    />
    <div className="flex min-w-0 flex-1 flex-col gap-x-3.5 gap-y-1.5 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <label
          htmlFor={inputId}
          className={`cursor-pointer text-[15px] leading-5 font-semibold wrap-anywhere ${check.eligible ? "" : "cursor-not-allowed text-muted"}`}
        >
          {displayValue(check.name)}
        </label>
        <p id={`${inputId}-detail`} className={smallText}>
          {checkNote(check, locale)}
        </p>
      </div>
      <p className={`${monoLine} text-muted wrap-anywhere sm:w-[170px] sm:shrink-0 sm:pt-1`}>
        {displayValue(check.id)}
      </p>
      <div className="flex shrink-0">
        <LevelPill plain level={check.eligible ? check.minimumStatus : "fail"} locale={locale} />
      </div>
    </div>
  </li>
);

/** The checks of the selected scan. The button needs one selected check. */
const CheckChoice = ({
  point,
  ...props
}: SiteProps & { readonly point: StartingPoint }): ReactElement => {
  const { view, locale } = props;
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(point.checks.filter(isDefault).map((check) => check.id)),
  );
  const toggle = (id: string, checked: boolean): void =>
    setSelected((current) => {
      const others = [...current].filter((item) => item !== id);
      return new Set(checked ? [...others, id] : others);
    });
  return (
    <div className="grid min-w-0 items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <ActionForm
        locale={locale}
        siteId={view.site.id}
        action="choose_baseline"
        className={`flex min-w-0 flex-col gap-3 p-5 sm:p-6 ${cardClass}`}
      >
        <input type="hidden" name="scan" value={point.scanId} />
        <p className={bodyText}>{say(copy.alert_explanation, locale)}</p>
        <fieldset className="min-w-0">
          <legend className="sr-only">{say(copy.selection_label, locale)}</legend>
          <ul>
            {point.checks.map((check) => (
              <CheckRow
                key={check.id}
                check={check}
                inputId={`check-${point.scanId}-${check.id}`}
                onToggle={(checked) => toggle(check.id, checked)}
                locale={locale}
              />
            ))}
          </ul>
        </fieldset>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border pt-4">
          <ActionButton type="submit" disabled={selected.size === 0} className="px-5!">
            {say(copy.use_starting_point, locale)}
          </ActionButton>
          <p role="status" className={smallText}>
            {m.web_selected_count_97636042({ count: String(selected.size) }, { locale })}
          </p>
        </div>
      </ActionForm>
      <aside className={`flex min-w-0 flex-col gap-3.5 p-5 sm:p-6 ${cardClass}`}>
        <h2 className="font-display text-xl leading-[26px] font-bold tracking-normal">
          {text("choose_starting_point_body", locale)}
        </h2>
        <p className={bodyText}>{m.web_the_button_stays_off_until_you_e7adde5d({}, { locale })}</p>
      </aside>
    </div>
  );
};

/** The completed scans, with the checks of the selected scan. */
const ScanChoice = ({
  points,
  ...props
}: SiteProps & { readonly points: ReadonlyArray<StartingPoint> }): ReactElement | null => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const active = points.find((point) => point.scanId === selectedId) ?? points[0];
  if (active === undefined) {
    return null;
  }
  const usable = active.checks.some((check) => check.eligible);
  return (
    <>
      <div
        id="starting-scans"
        className={`grid min-w-0 gap-4 p-5 sm:p-6 ${points.length > 1 ? "md:grid-cols-2" : ""} ${cardClass}`}
      >
        {points.map((point) => (
          <ScanTile
            key={point.scanId}
            point={point}
            selected={point.scanId === active.scanId}
            onSelect={() => setSelectedId(point.scanId)}
            {...props}
          />
        ))}
      </div>
      {usable ? (
        <CheckChoice key={active.scanId} point={active} {...props} />
      ) : (
        <ScanCard
          title={say(copy.unusable_heading, props.locale)}
          body={say(copy.unusable_body, props.locale)}
        >
          {isBusy(props) ? undefined : (
            <ScanForm {...props} action="start_fresh_baseline_scan">
              {say(copy.fresh_scan_action, props.locale)}
            </ScanForm>
          )}
        </ScanCard>
      )}
    </>
  );
};

export const StartingPointSetup = (props: SiteProps): ReactElement => {
  const { view, locale } = props;
  const points = (view.startingPoints ?? []).slice(0, 5);
  const hasStatus = view.baselineScan !== null && view.baselineScan.state !== "completed";
  return (
    <SetupFrame
      id="monitoring-starting-point"
      label={displayValue(view.site.domain)}
      locale={locale}
      heading={say(copy.heading, locale)}
      body={say(copy.body, locale)}
      current={3}
      copy={copy}
    >
      <ScanStatus {...props} />
      {points.length === 0 && !hasStatus && <FirstScan {...props} />}
      <ScanChoice points={points} {...props} />
    </SetupFrame>
  );
};
