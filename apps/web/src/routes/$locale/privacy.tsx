import { m } from "@isagentready/i18n";
import { PageHeader } from "@isagentready/ui/core/header";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { privacyCopy, privacyLastUpdated, privacyMeta } from "../../pages/page-copy.ts";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { breadcrumbList, pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl, siteBaseUrl } from "../../shell/site.ts";

const tocLabel: Readonly<Record<"en" | "nl", string>> = { en: "Contents", nl: "Inhoud" };

const tocLinkClass =
  "block rounded-[10px] px-3 py-2 font-body text-sm leading-[145%] text-base-content/70 hover:bg-base-300/60 hover:text-base-content transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The privacy statement view with a sticky section index on desktop. */
export const PrivacyView = ({ context }: { readonly context: PageContext }): ReactElement => {
  const { locale } = context;
  const copy = privacyCopy(locale);
  return (
    <>
      <div className="paper-hero-wash">
        <div className="content-product px-4 sm:px-6 pb-12 sm:pb-16">
          <PageHeader
            className="max-w-3xl"
            lead={copy.intro}
            meta={
              <p className="font-body text-sm text-muted">
                {`${copy.updated_label}: `}
                <time dateTime={privacyLastUpdated}>{privacyLastUpdated}</time>
              </p>
            }
          >
            {copy.heading}
          </PageHeader>
        </div>
      </div>

      <div className="content-product border-t border-border px-4 sm:px-6 py-16 sm:py-20">
        <div className="grid gap-8 lg:grid-cols-[14rem_minmax(0,48rem)] lg:items-start lg:gap-12">
          <aside className="lg:sticky lg:top-28 lg:self-start">
            <nav
              id="privacy-toc"
              aria-label={tocLabel[locale]}
              className="rounded-[20px] border border-border bg-base-200 p-4 sm:p-5"
            >
              <p className="px-3 font-body text-sm font-semibold text-muted">{tocLabel[locale]}</p>
              <ol className="mt-3 space-y-1">
                {copy.sections.map((section, index) => (
                  <li key={section.title}>
                    <a href={`#privacy-section-${index}`} className={tocLinkClass}>
                      {section.title}
                    </a>
                  </li>
                ))}
                <li>
                  <a href="#privacy-contact" className={tocLinkClass}>
                    {copy.contact_heading}
                  </a>
                </li>
              </ol>
            </nav>
          </aside>

          <article className="content-reading min-w-0">
            {copy.sections.map((section, index) => (
              <section
                key={section.title}
                id={`privacy-section-${index}`}
                className="mt-8 scroll-mt-28 border-t border-border pt-8 first:mt-0 first:border-t-0 first:pt-0"
              >
                <h2 className="text-editorial-heading text-xl">{section.title}</h2>
                <p className="mt-3 font-body text-base leading-[165%] text-base-content/80">
                  {section.body}
                </p>
              </section>
            ))}
            <section id="privacy-contact" className="mt-8 scroll-mt-28 border-t border-border pt-8">
              <h2 className="text-editorial-heading text-xl">{copy.contact_heading}</h2>
              <p className="mt-3 font-body text-base leading-[165%] text-base-content/80">
                {copy.contact_body}
              </p>
              <p className="mt-4">
                <TextLink
                  href={`/${locale}/contact`}
                  variant="primary"
                  trailingIcon="ph-arrow-right-bold"
                >
                  {copy.contact_link}
                </TextLink>
              </p>
            </section>
          </article>
        </div>
      </div>
      <PageFooter context={context} />
    </>
  );
};

const Privacy = (): ReactElement => <PrivacyView context={Route.useRouteContext()} />;

export const Route = createFileRoute("/$locale/privacy")({
  head: ({ match }) => {
    const site = shellSite(match.context.shell);
    const { locale } = match.context;
    const { title, description } = privacyMeta(locale);
    const url = localeUrl(site, locale, "/privacy");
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
          {
            "@type": "WebPage",
            name: title,
            url,
            dateModified: privacyLastUpdated,
            publisher: { "@id": `${siteBaseUrl(site)}/#organization` },
          },
        ],
      },
    });
  },
  component: Privacy,
});
