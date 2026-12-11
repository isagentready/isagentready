import { m } from "@isagentready/i18n";
import { CodeBlock } from "@isagentready/ui/atoms/code-block";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { PageHeader } from "@isagentready/ui/core/header";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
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

const tocLinkClass =
  "block rounded-lg px-2.5 py-1.5 text-sm text-base-content/70 hover:bg-base-content/5 hover:text-base-content transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const sectionClass =
  "scroll-mt-28 border-t border-base-content/8 pt-8 first:border-t-0 first:pt-0 mt-10 first:mt-0";

const bodyClass = "mt-3 text-base-content/80 leading-relaxed";

type SectionId = "user-agent" | "ja4" | "ip-addresses" | "other-requests" | "changes";

const Section = ({
  id,
  title,
  children,
}: {
  readonly id: SectionId;
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement => (
  <section id={id} className={sectionClass}>
    <h2 className="text-editorial-heading text-xl">{title}</h2>
    {children}
  </section>
);

/** One value to allowlist, with a label and a copy button. */
const Value = ({
  label,
  value,
  title,
}: {
  readonly label: string;
  readonly value: string;
  readonly title: string;
}): ReactElement => (
  <div className="mt-4">
    <p className="text-sm text-base-content/80">{label}</p>
    <CodeBlock
      className="mt-2"
      code={value}
      language="plain"
      title={title}
      showLanguage={false}
      wrap
      data-identity-value={value}
    />
  </div>
);

const ChangeEntry = ({
  change,
  copy,
  locale,
}: {
  readonly change: IdentityChange;
  readonly copy: ScannerIdentityCopy;
  readonly locale: PageContext["locale"];
}): ReactElement => (
  <li
    data-identity-change={change.status}
    className="rounded-2xl border border-base-content/8 bg-base-200/70 p-4 sm:p-5"
  >
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span
        className={
          change.status === "planned"
            ? "rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-warning-content"
            : "rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-semibold text-base-content"
        }
      >
        {copy.statusLabel[change.status]}
      </span>
      <time dateTime={change.date} className="text-sm text-base-content/65">
        {change.date}
      </time>
    </div>
    <p className="mt-3 text-sm text-base-content/80 leading-relaxed">{change.summary[locale]}</p>
    <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
      <dt className="text-base-content/65">{copy.scanLabel}</dt>
      <dd className="min-w-0 break-words font-mono text-xs leading-6">{change.scannerUserAgent}</dd>
      <dt className="text-base-content/65">{copy.auditLabel}</dt>
      <dd className="min-w-0 break-words font-mono text-xs leading-6">{change.auditUserAgent}</dd>
      <dt className="text-base-content/65">{copy.ja4Short}</dt>
      <dd className="min-w-0 break-all font-mono text-xs leading-6">{change.ja4}</dd>
      <dt className="text-base-content/65">{copy.ja4WithoutSniShort}</dt>
      <dd className="min-w-0 break-all font-mono text-xs leading-6">{change.ja4WithoutSni}</dd>
    </dl>
  </li>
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
  return (
    <>
      <div className="content-product px-4 sm:px-6 pb-16 sm:pb-24">
        <div className="mx-auto max-w-5xl">
          <PageHeader className="max-w-3xl lg:ml-[17rem]" lead={copy.lead}>
            {copy.heading}
          </PageHeader>

          <div className="mt-10 grid gap-10 lg:grid-cols-[14rem_minmax(0,48rem)] lg:gap-12">
            <aside className="lg:sticky lg:top-28 lg:self-start">
              <nav
                id="scanner-identity-toc"
                aria-label={copy.toc}
                className="rounded-2xl border border-base-content/8 bg-base-200/70 p-4"
              >
                <p className="px-2.5 text-label text-base-content/65">{copy.toc}</p>
                <ol className="mt-3 space-y-1">
                  {sections.map(([id, title]) => (
                    <li key={id}>
                      <a href={`#${id}`} className={tocLinkClass}>
                        {title}
                      </a>
                    </li>
                  ))}
                </ol>
              </nav>
            </aside>

            <article className="min-w-0">
              <Section id="user-agent" title={copy.userAgentHeading}>
                <Value
                  label={copy.scanUserAgentLabel}
                  value={currentIdentity.scannerUserAgent}
                  title="User-Agent"
                />
                <Value
                  label={copy.auditUserAgentLabel}
                  value={currentIdentity.auditUserAgent}
                  title="User-Agent"
                />
                <p className={bodyClass}>{copy.userAgentNote}</p>
              </Section>

              <Section id="ja4" title={copy.ja4Heading}>
                <Value label={copy.ja4Label} value={currentIdentity.ja4} title="JA4" />
                <Value
                  label={copy.ja4WithoutSniLabel}
                  value={currentIdentity.ja4WithoutSni}
                  title="JA4"
                />
                <p className={bodyClass}>{copy.ja4HttpNote}</p>
                <p className={bodyClass}>{copy.ja4Body}</p>
                <p className="mt-4">
                  <TextLink
                    href={tlsProfileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    icon="ph-github-logo-bold"
                  >
                    {copy.ja4Source}
                  </TextLink>
                </p>
              </Section>

              <Section id="ip-addresses" title={copy.ipHeading}>
                <p className={bodyClass}>{copy.ipBody}</p>
                <p className={bodyClass}>{copy.ipAdvice}</p>
              </Section>

              <Section id="other-requests" title={copy.otherHeading}>
                <p className={bodyClass}>{copy.otherBody}</p>
                <ul className="mt-3 list-disc space-y-2 pl-5 text-base-content/80 leading-relaxed">
                  <li>{copy.ownershipItem.replace("%{path}", ownershipProofPath)}</li>
                  <li>{copy.faviconItem}</li>
                </ul>
              </Section>

              <Section id="changes" title={copy.changesHeading}>
                <p className={bodyClass}>{copy.changesBody}</p>
                <p className="mt-4">
                  <TextLink
                    href={identityHistoryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    icon="ph-github-logo-bold"
                  >
                    {copy.changesHistory}
                  </TextLink>
                </p>
                <ol className="mt-6 space-y-4" aria-label={copy.changesHeading}>
                  {identityChanges.map((change) => (
                    <ChangeEntry
                      key={`${change.status}-${change.date}`}
                      change={change}
                      copy={copy}
                      locale={locale}
                    />
                  ))}
                </ol>
              </Section>
            </article>
          </div>
        </div>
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
