/** The history section: a table of the last versions, and the full changelog. */
import { m } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import type { MethodologyPageData } from "../../server/methodology.ts";
import { sectionHeadingClass } from "../page-intro.tsx";
import { cardClass, CheckpointLinks, MethodDisclosure } from "./parts.tsx";

type ChangelogEntry = MethodologyPageData["changelog"][number];

/** The versions that the table shows. The changelog below it lists each version. */
const tableRows = 4;

const versionHref = (locale: string, version: string, currentVersion: string): string =>
  version === currentVersion
    ? `/${locale}/methodology`
    : `/${locale}/methodology/${encodeURIComponent(version)}`;

/** The first sentence of a summary. The changelog shows the complete text. */
const firstSentence = (summary: string): string => /^.*?\.(?=\s|$)/s.exec(summary)?.[0] ?? summary;

const headClass =
  "border-b border-border py-2.5 font-mono text-[11px] leading-3.5 font-normal tracking-[0.08em] text-muted uppercase";

const CountCell = ({ count }: { readonly count: number }): ReactElement => (
  <td
    className={`py-3 pl-4 text-right font-mono text-sm leading-5 tabular-nums max-sm:hidden ${
      count === 0 ? "text-muted" : "text-base-content"
    }`}
  >
    {count}
  </td>
);

const VersionTable = ({
  locale,
  data,
}: {
  readonly locale: string;
  readonly data: MethodologyPageData;
}): ReactElement => {
  const counts = [
    m.web_intro_2832321f(),
    m.methodology_revised_f2794f85(),
    m.methodology_retired_91c70c10(),
  ];
  return (
    <div className="rounded-2xl border border-border bg-base-200 px-5 py-2">
      <table className="w-full table-fixed">
        <thead>
          <tr>
            <th scope="col" className={`w-[110px] text-left sm:w-[126px] ${headClass}`}>
              {m.web_version_e923c5cd()}
            </th>
            <th scope="col" className={`text-left ${headClass}`}>
              {m.default_summary_4ab71aad()}
            </th>
            {counts.map((label) => (
              <th
                key={label}
                scope="col"
                className={`w-[88px] pl-4 text-right max-sm:hidden ${headClass}`}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {data.changelog.slice(0, tableRows).map((entry) => {
            const shown = entry.version === data.version;
            return (
              <tr key={entry.version}>
                <th scope="row" className="py-3 text-left font-normal">
                  <Link
                    href={versionHref(locale, entry.version, data.currentVersion)}
                    aria-current={shown ? "page" : undefined}
                    className={`rounded font-mono text-sm leading-5 text-primary hover:brightness-110 ${
                      shown ? "font-semibold" : "underline decoration-1 underline-offset-[3px]"
                    }`}
                  >
                    {entry.version}
                  </Link>
                </th>
                <td className="py-3 text-sm leading-5 text-base-content">
                  {firstSentence(entry.summary)}
                </td>
                <CountCell count={entry.introduced.length} />
                <CountCell count={entry.revised.length} />
                <CountCell count={entry.retired.length} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

const ChangelogArticle = ({
  locale,
  entry,
  data,
}: {
  readonly locale: string;
  readonly entry: ChangelogEntry;
  readonly data: MethodologyPageData;
}): ReactElement => {
  const shown = entry.version === data.version;
  const changes = [
    [m.methodology_introduced_53b66054(), entry.introduced],
    [m.methodology_revised_f2794f85(), entry.revised],
    [m.methodology_retired_91c70c10(), entry.retired],
  ] as const;
  return (
    <article
      id={`changelog-${entry.version}`}
      data-changelog-entry={entry.version}
      className="py-4 first:pt-0 last:pb-0"
    >
      <p>
        <TextLink
          href={versionHref(locale, entry.version, data.currentVersion)}
          variant={shown ? "primary" : "default"}
          size="sm"
          className="font-mono"
          aria-current={shown ? "page" : undefined}
        >
          {entry.version}
        </TextLink>
      </p>
      <p className="mt-1 max-w-3xl text-sm leading-[22px] text-base-content">{entry.summary}</p>
      <dl className="mt-3 flex flex-col gap-2.5 text-sm leading-[22px]">
        {changes
          .filter(([, ids]) => ids.length > 0)
          .map(([label, ids]) => (
            <div key={label}>
              <dt className="text-[13px] leading-[18px] font-medium text-muted">{label}</dt>
              <dd className="mt-1 text-base-content">
                <CheckpointLinks locale={locale} items={ids} />
              </dd>
            </div>
          ))}
      </dl>
    </article>
  );
};

export const HistorySection = ({
  locale,
  data,
}: {
  readonly locale: string;
  readonly data: MethodologyPageData;
}): ReactElement => {
  const older = data.changelog.length - tableRows;
  const oldest = data.changelog.at(-1)?.version ?? "";
  const scoringPath = `/api/v2/methodology/${data.scoring.version}/scoring`;
  return (
    <section
      id="changelog"
      aria-labelledby="methodology-changelog"
      className="flex scroll-mt-28 flex-col gap-4 max-sm:pt-4 sm:pt-10"
    >
      <h2 id="methodology-changelog" className={sectionHeadingClass}>
        {m.methodology_version_history_946384a9()}
      </h2>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          <VersionTable locale={locale} data={data} />
          {older > 0 && (
            <p className="text-[13px] leading-5 text-muted">
              {m.web_count_older_version_back_to_version_b6044827({
                count: older,
                version: oldest,
              })}
            </p>
          )}
        </div>
        <div className={`flex flex-col gap-3 rounded-2xl! p-5 ${cardClass}`}>
          <p className="font-mono text-xs leading-4 font-medium break-all text-base-content">
            {scoringPath}
          </p>
          <p>
            <TextLink href={scoringPath} variant="primary" size="sm">
              {m.methodology_scoring_document_json_577a2562()}
            </TextLink>
          </p>
        </div>
      </div>
      <MethodDisclosure
        id="changelog-versions"
        title={m.methodology_changelog_ca46b7d7()}
        subtitle={m.methodology_current_version_version_0cd0a48f({ version: data.currentVersion })}
      >
        <div className="divide-y divide-border">
          {data.changelog.map((entry) => (
            <ChangelogArticle key={entry.version} locale={locale} entry={entry} data={data} />
          ))}
        </div>
      </MethodDisclosure>
    </section>
  );
};
