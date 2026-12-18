import { m } from "@isagentready/i18n";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { formatDayFirst } from "@isagentready/ui/format-date";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { developerPage } from "../../pages/page-copy.ts";
import { PageCrumbs } from "../../pages/page-intro.tsx";
import {
  currentIdentity,
  identityChanges,
  identityHistoryUrl,
  type IdentityChange,
  ownershipProofPath,
  scannerIdentityCopy,
  type ScannerIdentityCopy,
  tlsProfileUrl,
} from "../../pages/scanner-identity.ts";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { breadcrumbList, pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl } from "../../shell/site.ts";

type SectionId = "user-agent" | "ja4" | "ip-addresses" | "other-requests" | "changes";

const bodyClass = "text-base leading-[26px] text-muted";

const linkClass =
  "rounded font-semibold text-primary underline decoration-1 underline-offset-[3px] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const Section = ({
  id,
  title,
  children,
}: {
  readonly id: SectionId;
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement => (
  <section id={id} className="flex scroll-mt-28 flex-col gap-4">
    <h2 className="font-display text-2xl leading-[30px] font-extrabold tracking-[-0.02em] text-base-content sm:text-[28px] sm:leading-[34px]">
      {title}
    </h2>
    {children}
  </section>
);

/** One value to allowlist, with a label and a copy button. */
const Value = ({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}): ReactElement => (
  <>
    <p className={bodyClass}>{label}</p>
    <div
      data-identity-value={value}
      className="flex items-start gap-4 rounded-[12px] border border-border bg-base-200 px-4 py-3.5"
    >
      <code className="min-w-0 flex-1 font-mono text-sm leading-6 wrap-anywhere text-base-content">
        {value}
      </code>
      <CopyButton
        text={value}
        snippet="code-plain"
        withText
        className="rounded-[4px]! bg-transparent! p-0! leading-6! text-muted! hover:text-base-content! pointer-coarse:-my-2.5 pointer-coarse:min-w-11"
      />
    </div>
  </>
);

const codeTerms = /(\/\.well-known\/\S+\.txt|mint\/\d+\.\d+\.\d+|\/favicon\.ico)/u;

/** A text with its paths and its user agent in the code font. */
const CodeTerms = ({ text }: { readonly text: string }): ReactElement => (
  <>
    {text.split(codeTerms).map((part, index) =>
      codeTerms.test(part) ? (
        <code
          key={`${index}-${part}`}
          className="font-mono text-sm wrap-anywhere text-base-content"
        >
          {part}
        </code>
      ) : (
        part
      ),
    )}
  </>
);

const NumberedItem = ({
  number,
  text,
}: {
  readonly number: number;
  readonly text: string;
}): ReactElement => (
  <li className="flex gap-3">
    <span className="font-mono text-[13px] leading-[26px] text-primary" aria-hidden="true">
      {String(number).padStart(2, "0")}
    </span>
    <p className={`min-w-0 ${bodyClass}`}>
      <CodeTerms text={text} />
    </p>
  </li>
);

const changeStyles = {
  planned: {
    card: "border-dashed border-score-mid/45",
    badge: "bg-score-mid/15 text-score-mid-text",
  },
  live: { card: "border-border", badge: "bg-score-high/15 text-score-high-text" },
} as const;

const ChangeEntry = ({
  change,
  copy,
  locale,
}: {
  readonly change: IdentityChange;
  readonly copy: ScannerIdentityCopy;
  readonly locale: PageContext["locale"];
}): ReactElement => {
  const style = changeStyles[change.status];
  const values = [
    [copy.scanLabel, change.scannerUserAgent],
    [copy.auditLabel, change.auditUserAgent],
    [copy.ja4Short, change.ja4],
    [copy.ja4WithoutSniShort, change.ja4WithoutSni],
  ] as const;
  return (
    <li
      data-identity-change={change.status}
      className={`flex flex-col gap-3.5 rounded-2xl border bg-base-200 p-5 ${style.card}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] leading-3.5 font-semibold ${style.badge}`}
        >
          {copy.statusLabel[change.status]}
        </span>
        <time dateTime={change.date} className="text-[15px] leading-5 font-bold text-base-content">
          {formatDayFirst(change.date, locale)}
        </time>
      </div>
      <p className="text-[15px] leading-6 wrap-anywhere text-muted">{change.summary[locale]}</p>
      <dl className="flex flex-col gap-1.5 border-t border-border pt-3 font-mono text-xs leading-5">
        {values.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-x-4 sm:flex-row">
            <dt className="text-muted sm:w-[140px] sm:shrink-0">{label}</dt>
            <dd className="min-w-0 wrap-anywhere text-base-content">{value}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
};

const Intro = ({
  locale,
  copy,
  sections,
}: {
  readonly locale: PageContext["locale"];
  readonly copy: ScannerIdentityCopy;
  readonly sections: ReadonlyArray<readonly [SectionId, string]>;
}): ReactElement => (
  <header className="flex flex-col gap-5">
    <PageCrumbs
      trail={[
        { label: m.default_home_5f47dfe0(), href: `/${locale}/` },
        {
          label: developerPage("isagentready", locale).copy.heading,
          href: `/${locale}/developers`,
        },
      ]}
      current={copy.heading}
    />
    <h1 className="font-display text-[36px] leading-10 font-extrabold tracking-[-0.03em] text-base-content sm:text-[56px] sm:leading-[58px]">
      {copy.heading}
    </h1>
    <p className="text-base leading-[26px] text-muted sm:text-lg sm:leading-[29px]">{copy.lead}</p>
    <nav
      id="scanner-identity-toc"
      aria-labelledby="scanner-identity-toc-label"
      className="flex flex-wrap gap-x-5 gap-y-2 rounded-2xl border border-border px-[18px] py-3.5"
    >
      <span
        id="scanner-identity-toc-label"
        className="text-[11px] leading-5 font-semibold text-muted"
      >
        {copy.toc}
      </span>
      {sections.map(([id, title]) => (
        <a
          key={id}
          href={`#${id}`}
          className="rounded text-sm leading-5 font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:py-3"
        >
          {title}
        </a>
      ))}
    </nav>
  </header>
);

/** The scanner identity page: what a site owner allowlists, and the announced changes. */
export const ScannerIdentityView = ({
  context,
}: {
  readonly context: PageContext;
}): ReactElement => {
  const { locale } = context;
  const copy = scannerIdentityCopy(locale);
  const sections: ReadonlyArray<readonly [SectionId, string]> = [
    ["user-agent", copy.userAgentHeading],
    ["ja4", copy.ja4Heading],
    ["ip-addresses", copy.ipHeading],
    ["other-requests", copy.otherHeading],
    ["changes", copy.changesHeading],
  ];
  const otherRequests = [
    copy.ownershipItem.replace("%{path}", ownershipProofPath),
    copy.faviconItem,
  ];
  return (
    <>
      <div className="mx-auto flex w-full max-w-[816px] flex-col gap-10 px-5 pt-8 pb-16 sm:px-6 sm:pt-[72px] sm:pb-24">
        <Intro locale={locale} copy={copy} sections={sections} />

        <Section id="user-agent" title={copy.userAgentHeading}>
          <Value label={copy.scanUserAgentLabel} value={currentIdentity.scannerUserAgent} />
          <Value label={copy.auditUserAgentLabel} value={currentIdentity.auditUserAgent} />
          <p className={bodyClass}>{copy.userAgentNote}</p>
        </Section>

        <Section id="ja4" title={copy.ja4Heading}>
          <Value label={copy.ja4Label} value={currentIdentity.ja4} />
          <Value label={copy.ja4WithoutSniLabel} value={currentIdentity.ja4WithoutSni} />
          <p className={bodyClass}>
            {`${copy.ja4HttpNote} ${copy.ja4Body} `}
            <a href={tlsProfileUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {copy.ja4Source}
            </a>
          </p>
        </Section>

        <Section id="ip-addresses" title={copy.ipHeading}>
          <p className={bodyClass}>{copy.ipBody}</p>
          <p className="rounded-[12px] border border-card-teal/20 bg-card-teal/9 px-5 py-4 text-base leading-[26px] text-base-content">
            {copy.ipAdvice}
          </p>
        </Section>

        <Section id="other-requests" title={copy.otherHeading}>
          <p className={bodyClass}>{copy.otherBody}</p>
          <ol className="flex flex-col gap-4">
            {otherRequests.map((text, index) => (
              <NumberedItem key={text} number={index + 1} text={text} />
            ))}
          </ol>
        </Section>

        <Section id="changes" title={copy.changesHeading}>
          <p className={bodyClass}>{copy.changesBody}</p>
          <ol className="flex flex-col gap-4" aria-label={copy.changesHeading}>
            {identityChanges.map((change) => (
              <ChangeEntry
                key={`${change.status}-${change.date}`}
                change={change}
                copy={copy}
                locale={locale}
              />
            ))}
          </ol>
          <p className="text-[15px] leading-[22px]">
            <a
              href={identityHistoryUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={linkClass}
            >
              {copy.changesHistory}
              <span aria-hidden="true">{" ↗"}</span>
            </a>
          </p>
        </Section>
      </div>
      <PageFooter context={context} />
    </>
  );
};

const ScannerIdentity = (): ReactElement => (
  <ScannerIdentityView context={Route.useRouteContext()} />
);

export const Route = createFileRoute("/$locale/scanner-identity")({
  head: ({ match }) => {
    const site = shellSite(match.context.shell);
    const { locale } = match.context;
    const { title, description } = scannerIdentityCopy(locale);
    const url = localeUrl(site, locale, "/scanner-identity");
    return pageHead(match, {
      pageTitle: title,
      seo: {
        title,
        description,
        url,
        jsonLd: [
          breadcrumbList([
            [m.default_home_5f47dfe0(), localeUrl(site, locale, "/")],
            [title, url],
          ]),
        ],
      },
    });
  },
  component: ScannerIdentity,
});
